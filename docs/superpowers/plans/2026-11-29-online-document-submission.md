# Online Document Submission & Requirements Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable end-to-end no-walk-in academic document requests with per-category requirements checklists, optional downloadable blank form templates, student file uploads, online resubmission when returned/info-requested, and staff release attachments across both Local Mode and Supabase.

**Architecture:** Extend `document_types` (requirements checklist, `requires_attachment`, optional blank form template), `documents` (`purpose`, `additional_info`), and add `document_attachments` backed by Supabase Storage (`document-files`) in cloud mode and IndexedDB (`localFileStore.ts` with SSR memory fallback) in Local Mode. Fix `transition_document` so `return` and `request_additional_info` hold the current workflow step, add `resubmit_document` RPC in both SQL and `localClient.ts`, and wire shared mobile-responsive attachment components across Admin, Student, and Staff views.

**Tech Stack:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Radix UI, Supabase (Postgres + Storage + RLS), IndexedDB, Node.js native test runner (`node --import tsx --test`).

**Spec:** `docs/superpowers/specs/2026-11-29-online-document-submission-design.md`

## Global Constraints

- Dual Backend Rule (`AGENTS.md`): Every schema addition, query, storage operation, and RPC must work identically in `NEXT_PUBLIC_LOCAL_MODE=true` (`src/lib/supabase/localClient.ts` + `src/lib/supabase/mockData.ts`) and Supabase (`supabase/migrations/004_online_document_submission.sql` + `src/types/database.ts`).
- Storage Quota Safety: Never base64-encode file contents into `localStorage`; Local Mode file blobs live in IndexedDB (`docytrack_local_files_v1`) with an in-memory `Map` fallback when `indexedDB` is unavailable (SSR / Node tests).
- File Constraints: Accept `.pdf`, `.png`, `.jpg`, `.jpeg`, `.doc`, `.docx` (`application/pdf`, `image/png`, `image/jpeg`, `application/msword`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`); reject 0-byte files, files > `10 * 1024 * 1024` bytes (10 MB), and batches > 5 files.
- Public Privacy: `/track` must never select or display `purpose`, `additional_info`, or `document_attachments`.
- UI & Hooks (`AGENTS.md`): Ensure dialogs, file cards, and forms fit cleanly on `360px` mobile viewports with centered modals and truncated long filenames; never place React hooks after conditional early returns.
- Dirty Working Tree Safety: Do not run `git reset` or stage unrelated pre-existing modified files; verify each task with `npm test` and `npm run type-check`.

## Review Focus

1. **Upgrading pre-existing `localStorage` data (`docytrack_local_db_v1`):** Existing local databases lack `document_attachments` and lack `requirements` / `requires_attachment` / `template_file_name` / `template_file_path` on `document_types` rows; `getLocalDB()` must backfill missing tables and missing per-row defaults without wiping user-created requests or custom document types (tested in Task 2).
2. **Special characters & Unicode in uploaded filenames + SSR environment:** Filenames like `"Juan (Final) Grade Slip #1.pdf"` break Supabase Storage URLs if unsanitized, and `indexedDB` is `undefined` in SSR/Node; storage paths must sanitize keys while keeping display `file_name` intact, and `localFileStore` must fall back to memory when `indexedDB` is absent (tested in Task 1).
3. **Invalid file in a multi-file batch:** Selecting one valid PDF plus one 12 MB or `.exe` file must fail validation *before* inserting a `documents` row or calling `resubmit_document`, preventing half-submitted orphan records (tested in Task 1 & enforced in Task 4).
4. **Step preservation on `return` / `request_additional_info` and duplicate `resubmit_document` calls:** Returning or requesting info at step 4 (College Dean) must keep `current_step_id` at step 4 (not advance to step 5), restore `under_review` on resubmit for `step_order > 1` (or `submitted` for `step_order === 1`), and reject `resubmit_document` if status is not `returned` or `additional_info_requested` (tested in Task 2).
5. **Dual `allowed_actions` JSON shape (`string[]` vs `Record<string, boolean>`):** `mockData.ts` stores `allowed_actions` as `string[]` whereas SQL stores `Record<string, boolean>`; `normalizeAllowedActions` must handle both shapes plus `null` so `DocumentDetailPage` and `admin/workflows/page.tsx` never render array indices `"0"`, `"1"` as action names (tested in Task 1).

---

### Task 1: Attachment Utilities, `allowed_actions` Normalizer, and Local File Store

**Files:**
- Create: `src/lib/attachments.ts`
- Create: `src/lib/supabase/localFileStore.ts`
- Modify: `package.json`
- Modify: `tests/utils.test.ts`
- Test: `tests/attachments.test.ts`

**Interfaces:**
- Produces in `src/lib/attachments.ts`:
  - `ATTACHMENT_BUCKET = "document-files"`
  - `MAX_ATTACHMENT_SIZE_BYTES = 10 * 1024 * 1024`
  - `MAX_ATTACHMENTS_PER_UPLOAD = 5`
  - `ACCEPTED_ATTACHMENT_EXTENSIONS = ".pdf,.png,.jpg,.jpeg,.doc,.docx"`
  - `AttachmentCategory = "submission" | "resubmission" | "release"`
  - `DocumentAttachmentRow` interface (`id`, `document_id`, `uploaded_by`, `uploader_role`, `category`, `file_name`, `file_path`, `file_size`, `mime_type`, `created_at`, `uploaded_by_profile?: { full_name: string; role: string } | null`)
  - `validateAttachmentFiles(files: Array<{ name: string; size: number; type?: string }>): string | null`
  - `sanitizeStorageFileName(fileName: string): string`
  - `buildAttachmentStoragePath(documentId: string, fileName: string): string`
  - `buildTemplateStoragePath(docTypeId: string, fileName: string): string`
  - `formatFileSize(bytes: number): string`
  - `parseRequirementsText(input: string): string[]`
  - `formatRequirementsText(items: unknown): string`
  - `normalizeAllowedActions(raw: unknown): string[]`
  - `resolveFileAccessUrl(supabase: any, filePath: string, bucket?: string): Promise<string>`
- Produces in `src/lib/supabase/localFileStore.ts`:
  - `putLocalFile(bucket: string, path: string, file: Blob): Promise<void>`
  - `getLocalFileBlob(bucket: string, path: string): Promise<Blob | null>`
  - `createLocalFileUrl(bucket: string, path: string): Promise<string | null>`
  - `removeLocalFiles(bucket: string, paths: string[]): Promise<void>`

- [ ] **Step 1: Update `package.json` test script and align `tests/utils.test.ts` semantic status token assertion**

- Update `"test"` in `package.json` from `"node --import tsx --test tests/utils.test.ts"` to `"node --no-deprecation --import tsx --test 'tests/*.test.ts'"` (suppressing Node 22's `tsx` `DEP0205` loader deprecation noise so test output is pristine).
- In `tests/utils.test.ts`, update `getStatusColor` assertions from `"green"` / `"red"` to `"bg-success"` / `"bg-destructive"` to match `src/lib/utils.ts` semantic tokens.

- [ ] **Step 2: Write the failing unit tests in `tests/attachments.test.ts`**

```ts
import test from "node:test";
import assert from "node:assert/strict";
import {
  validateAttachmentFiles,
  sanitizeStorageFileName,
  buildAttachmentStoragePath,
  normalizeAllowedActions,
  parseRequirementsText,
  formatRequirementsText,
  formatFileSize,
} from "../src/lib/attachments";
import {
  putLocalFile,
  getLocalFileBlob,
  removeLocalFiles,
} from "../src/lib/supabase/localFileStore";

test("validateAttachmentFiles accepts valid PDF/image/DOCX batches and rejects empty, oversized, bad-extension, or >5 files", () => {
  assert.equal(
    validateAttachmentFiles([
      { name: "inc-form.pdf", size: 120_000, type: "application/pdf" },
      { name: "grade-slip.JPG", size: 500_000, type: "image/jpeg" },
    ]),
    null
  );
  assert.match(validateAttachmentFiles([{ name: "empty.pdf", size: 0, type: "application/pdf" }]) || "", /empty/i);
  assert.match(validateAttachmentFiles([{ name: "huge.pdf", size: 11 * 1024 * 1024, type: "application/pdf" }]) || "", /10 MB/i);
  assert.match(validateAttachmentFiles([{ name: "payload.exe", size: 1024, type: "application/octet-stream" }]) || "", /supported|type|format/i);
  assert.match(
    validateAttachmentFiles(Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.pdf`, size: 100, type: "application/pdf" }))) || "",
    /5 files/i
  );
});

test("sanitizeStorageFileName strips unsafe URL characters while keeping extension", () => {
  const clean = sanitizeStorageFileName("Juan (Final) Grade Slip #1.pdf");
  assert.match(clean, /^[a-zA-Z0-9._-]+$/);
  assert.ok(clean.endsWith(".pdf"));
  const path = buildAttachmentStoragePath("doc-123", "Juan (Final) Grade Slip #1.pdf");
  assert.ok(path.startsWith("requests/doc-123/"));
});

test("normalizeAllowedActions handles string arrays, boolean maps, and nullish values", () => {
  assert.deepEqual(normalizeAllowedActions(["receive", "return"]), ["receive", "return"]);
  assert.deepEqual(normalizeAllowedActions({ receive: true, reject: false, approve: true }), ["receive", "approve"]);
  assert.deepEqual(normalizeAllowedActions(null), []);
});

test("parseRequirementsText and formatRequirementsText round-trip cleanly", () => {
  const parsed = parseRequirementsText("  Signed INC Form \n\n Copy of Grades \n ");
  assert.deepEqual(parsed, ["Signed INC Form", "Copy of Grades"]);
  assert.equal(formatRequirementsText(parsed), "Signed INC Form\nCopy of Grades");
  assert.equal(formatRequirementsText(null), "");
  assert.equal(formatFileSize(1536), "1.5 KB");
});

test("localFileStore works in Node/SSR without indexedDB via memory fallback", async () => {
  const blob = new Blob(["hello world"], { type: "application/pdf" });
  await putLocalFile("document-files", "requests/doc-1/test.pdf", blob);
  const loaded = await getLocalFileBlob("document-files", "requests/doc-1/test.pdf");
  assert.ok(loaded);
  assert.equal(await loaded.text(), "hello world");
  await removeLocalFiles("document-files", ["requests/doc-1/test.pdf"]);
  assert.equal(await getLocalFileBlob("document-files", "requests/doc-1/test.pdf"), null);
});
```

- [ ] **Step 3: Run `npm test` to verify `tests/attachments.test.ts` fails**

Run: `npm test`
Expected: FAIL (`Cannot find module '../src/lib/attachments'`)

- [ ] **Step 4: Implement `src/lib/supabase/localFileStore.ts` and `src/lib/attachments.ts`**

- In `src/lib/supabase/localFileStore.ts`: Use IndexedDB database `"docytrack_local_files_v1"` with object store `"files"` when `typeof indexedDB !== "undefined"`, and fall back to a module-level `Map<string, Blob>` otherwise (or if IndexedDB open fails in private browsing). `createLocalFileUrl` returns `URL.createObjectURL(blob)` when `blob` exists.
- In `src/lib/attachments.ts`: Implement all exported constants and functions. `resolveFileAccessUrl(supabase, filePath, bucket = ATTACHMENT_BUCKET)` returns `filePath` directly if `filePath.startsWith("/")` or `filePath.startsWith("http")`, otherwise calls `await supabase.storage.from(bucket).createSignedUrl(filePath, 3600)` and returns `data.signedUrl`.

- [ ] **Step 5: Run `npm test` and `npm run type-check` to verify Task 1 passes**

Run: `npm test && npm run type-check`
Expected: PASS with 0 errors.

---

### Task 2: Database Migration, Types, Printable Blank Templates, and Local Client Parity

**Files:**
- Create: `supabase/migrations/004_online_document_submission.sql`
- Create: `public/templates/adding-subjects-form.html`
- Create: `public/templates/dropping-subjects-form.html`
- Create: `public/templates/shifting-application-form.html`
- Create: `public/templates/inc-completion-form.html`
- Create: `public/templates/inc-removal-form.html`
- Create: `public/templates/graduation-clearance-form.html`
- Create: `public/templates/overload-permit-form.html`
- Modify: `src/types/database.ts`
- Modify: `src/lib/supabase/mockData.ts`
- Modify: `src/lib/supabase/localClient.ts`
- Test: `tests/localClientWorkflow.test.ts`

**Interfaces:**
- Consumes: `normalizeAllowedActions` from `src/lib/attachments.ts`; `putLocalFile`, `createLocalFileUrl`, `removeLocalFiles` from `src/lib/supabase/localFileStore.ts`.
- Produces:
  - Updated `Database` types in `src/types/database.ts`:
    - `document_types`: adds `requirements: Json`, `requires_attachment: boolean`, `template_file_name: string | null`, `template_file_path: string | null`
    - `documents`: adds `purpose: string | null`, `additional_info: string | null`
    - `document_attachments` table (`id`, `document_id`, `uploaded_by`, `uploader_role`, `category`, `file_name`, `file_path`, `file_size`, `mime_type`, `created_at`)
    - `Functions.resubmit_document`: `Args: { p_document_id: string; p_remarks: string; p_user_id?: string | null }`, `Returns: boolean`
    - `Enums.attachment_category`: `"submission" | "resubmission" | "release"`
  - Updated `MockDB` in `src/lib/supabase/mockData.ts` with `document_attachments: any[]` and seeded `requirements`, `requires_attachment`, `template_file_name`, `template_file_path` on all 7 `document_types`, plus `purpose` / `additional_info` on seeded `documents`.
  - Updated `createLocalClient()` in `src/lib/supabase/localClient.ts` supporting `document_attachments` joins (`uploaded_by_profile`), `storage.from(bucket).upload / createSignedUrl / getPublicUrl / remove`, step-preserving `transition_document` on `return` / `request_additional_info`, and `resubmit_document` RPC.

- [ ] **Step 1: Write the failing workflow & migration-safety tests in `tests/localClientWorkflow.test.ts`**

```ts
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
});

test("return and request_additional_info preserve current_step_id and resubmit_document restores active review", async () => {
  installMockBrowserStorage();
  const supabase = createLocalClient();
  await supabase.auth.signInWithPassword({ email: "dean@demo.edu" });

  // doc-mock-2 is at step-2-4 (College Dean, step_order 4) in mockData
  const { data: before } = await supabase.from("documents").select("*").eq("id", "doc-mock-2").single();
  const originalStepId = before.current_step_id;

  // Missing remarks on return must error
  const missingRemarks = await supabase.rpc("transition_document", {
    p_document_id: "doc-mock-2",
    p_action: "return",
    p_user_id: "user-dean-1",
    p_internal_remarks: "",
    p_public_remarks: "",
    p_destination_department_id: null,
  });
  assert.ok(missingRemarks.error);

  const returned = await supabase.rpc("transition_document", {
    p_document_id: "doc-mock-2",
    p_action: "return",
    p_user_id: "user-dean-1",
    p_internal_remarks: "Missing adviser signature",
    p_public_remarks: "Please attach signed dropping slip",
    p_destination_department_id: null,
  });
  assert.equal(returned.error, null);

  const { data: afterReturn } = await supabase.from("documents").select("*").eq("id", "doc-mock-2").single();
  assert.equal(afterReturn.current_status, "returned");
  assert.equal(afterReturn.current_step_id, originalStepId);

  // Student signs in, uploads attachment, and resubmits
  await supabase.auth.signInWithPassword({ email: "student@demo.edu" });
  const uploadRes = await supabase.storage
    .from("document-files")
    .upload("requests/doc-mock-2/signed.pdf", new Blob(["pdf-bytes"], { type: "application/pdf" }));
  assert.equal(uploadRes.error, null);

  const signedRes = await supabase.storage.from("document-files").createSignedUrl("requests/doc-mock-2/signed.pdf", 3600);
  assert.equal(signedRes.error, null);
  assert.ok(signedRes.data?.signedUrl);

  const resubmitRes = await supabase.rpc("resubmit_document", {
    p_document_id: "doc-mock-2",
    p_remarks: "Uploaded signed dropping slip.",
    p_user_id: "user-student-1",
  });
  assert.equal(resubmitRes.error, null);

  const { data: afterResubmit } = await supabase.from("documents").select("*").eq("id", "doc-mock-2").single();
  assert.equal(afterResubmit.current_status, "under_review");
  assert.equal(afterResubmit.current_step_id, originalStepId);

  // Second resubmit call while already under_review must fail
  const duplicateResubmit = await supabase.rpc("resubmit_document", {
    p_document_id: "doc-mock-2",
    p_remarks: "Duplicate click",
    p_user_id: "user-student-1",
  });
  assert.ok(duplicateResubmit.error);

  delete (globalThis as any).window;
});
```

- [ ] **Step 2: Run `npm test` to verify `tests/localClientWorkflow.test.ts` fails**

Run: `npm test`
Expected: FAIL (`types.requirements` undefined and `resubmit_document` RPC not implemented).

- [ ] **Step 3: Create `supabase/migrations/004_online_document_submission.sql` and update `src/types/database.ts`**

- In `supabase/migrations/004_online_document_submission.sql`:
  - `ALTER TABLE document_types` adding `requirements JSONB NOT NULL DEFAULT '[]'::jsonb`, `requires_attachment BOOLEAN NOT NULL DEFAULT FALSE`, `template_file_name VARCHAR(255)`, `template_file_path TEXT`.
  - `ALTER TABLE documents` adding `purpose TEXT`, `additional_info TEXT`.
  - `CREATE TYPE attachment_category AS ENUM ('submission', 'resubmission', 'release');` (guarded with `DO $$ BEGIN ... EXCEPTION WHEN duplicate_object THEN NULL; END $$;`).
  - `CREATE TABLE IF NOT EXISTS document_attachments (...)` with indexes `idx_document_attachments_document_id` and `idx_document_attachments_uploaded_by`.
  - Enable RLS on `document_attachments` and create policies using `(select auth.uid())` initplan caching per `supabase-postgres-best-practices`:
    - `SELECT`: `can_access_document((select auth.uid()), document_id)`
    - `INSERT` (student): `uploaded_by = (select auth.uid()) AND uploader_role = 'student' AND category IN ('submission', 'resubmission') AND can_access_document((select auth.uid()), document_id)`
    - `INSERT` (staff release): `uploaded_by = (select auth.uid()) AND uploader_role IN ('department_chair', 'college_dean', 'university_registrar', 'system_admin') AND category = 'release' AND can_access_document((select auth.uid()), document_id)`
  - Seed private storage bucket `document-files` (`INSERT INTO storage.buckets (id, name, public, file_size_limit) VALUES ('document-files', 'document-files', false, 10485760) ON CONFLICT (id) DO NOTHING;`) and storage policies on `storage.objects` for `templates/*` and `requests/*` using `(select auth.uid())`.
  - Update `workflow_steps` step 4 (`Received by College Dean`) and step 7 (`Registrar Final Review`) `allowed_actions` to also permit `request_additional_info` if missing, and `UPDATE document_types` for standard seeded names with default `requirements`, `requires_attachment`, `template_file_name`, `template_file_path`.
  - Replace `transition_document` so `p_action IN ('return', 'reject', 'request_additional_info')` requires non-empty `(COALESCE(NULLIF(BTRIM(p_internal_remarks), ''), NULLIF(BTRIM(p_public_remarks), '')))`, keeps `current_step_id = v_document.current_step_id` and `current_department_id = v_document.current_department_id` when `p_action IN ('return', 'request_additional_info')`, and falls back `public_remarks` to `p_internal_remarks` on `return` / `request_additional_info` when `p_public_remarks` is empty.
  - Create `resubmit_document(p_document_id UUID, p_remarks TEXT, p_user_id UUID DEFAULT NULL) RETURNS BOOLEAN SECURITY DEFINER SET search_path = public` verifying owning student, verifying `current_status IN ('returned', 'additional_info_requested')`, setting `current_status = CASE WHEN COALESCE(v_current_step.step_order, 1) > 1 THEN 'under_review'::document_status ELSE 'submitted'::document_status END`, inserting `document_logs`, and notifying active handlers for that step/department.
- Update `src/types/database.ts` to match all added columns, `document_attachments` table, `resubmit_document` function, and `attachment_category` enum.

- [ ] **Step 4: Create printable HTML blank form templates in `public/templates/` and update `src/lib/supabase/mockData.ts` + `src/lib/supabase/localClient.ts`**

- Create the 7 clean printable HTML templates in `public/templates/` (`adding-subjects-form.html`, `dropping-subjects-form.html`, `shifting-application-form.html`, `inc-completion-form.html`, `inc-removal-form.html`, `graduation-clearance-form.html`, `overload-permit-form.html`) with university header, fillable blank lines/boxes, signature blocks (Student, Instructor/Adviser, Dept Chair, Dean, Registrar), and a `@media print { .no-print { display: none; } }` toolbar button (`window.print()` — "Print / Save as PDF").
- In `src/lib/supabase/mockData.ts`:
  - Add `requirements`, `requires_attachment`, `template_file_name`, `template_file_path` to each of the 7 `documentTypesRaw` entries (mark external-signature forms like Adding, Dropping, Shifting, INC Completion, INC Removal, Overload Permit `requires_attachment: true`; mark Graduation Clearance `requires_attachment: false` so both required and optional flows can be demoed immediately).
  - Add `"request_additional_info"` to step 4 (`Received by College Dean`) and step 7 (`Registrar Final Review`) `allowed_actions` in `mockData.ts` as well.
  - Add realistic `purpose` and `additional_info` strings on `doc-mock-1`..`doc-mock-5`, and add `document_attachments: []` (plus 1 sample `/templates/...` attachment on `doc-mock-1` so reviewers immediately see how attachments look in the demo!).
- In `src/lib/supabase/localClient.ts`:
  - In `getLocalDB()`: backfill missing `MockDB` arrays AND merge missing `requirements`, `requires_attachment`, `template_file_name`, `template_file_path` onto existing `document_types` rows by matching `id` or `type_name` against `defaults.document_types` (defaulting unknown custom types to `requirements: []`, `requires_attachment: false`, `template_file_name: null`, `template_file_path: null`).
  - In `expandRow`: when `table === "document_attachments"`, attach `item.uploaded_by_profile = db.profiles.find((p) => p.id === item.uploaded_by) || null`.
  - In `transition_document`: validate allowed actions via `normalizeAllowedActions(currentStep.allowed_actions)` when `currentStep?.allowed_actions` is set; require non-empty remarks (`p_internal_remarks?.trim() || p_public_remarks?.trim()`) on `return`, `reject`, and `request_additional_info`; do **not** advance `doc.current_step_id` or change `doc.current_department_id` when `p_action` is `return` or `request_additional_info`; ensure `public_remarks` falls back to `p_internal_remarks` on `return` / `request_additional_info`.
  - Implement `resubmit_document` RPC in `rpc(funcName, params)` matching the SQL contract.
  - Implement `storage.from(bucket)` methods `upload`, `createSignedUrl`, `getPublicUrl`, and `remove` using `localFileStore.ts` (returning static paths directly when `path.startsWith("/")`).

- [ ] **Step 5: Run `npm test` and `npm run type-check` to verify Task 2 passes**

Run: `npm test && npm run type-check`
Expected: PASS with all unit and workflow tests green and 0 TypeScript errors.

---

### Task 3: Shared Attachment UI Components, Admin Document Types Config, and Workflow Action Display Fix

**Files:**
- Create: `src/components/FileUploadField.tsx`
- Create: `src/components/AttachmentList.tsx`
- Modify: `src/app/admin/document-types/page.tsx`
- Modify: `src/app/admin/workflows/page.tsx`

**Interfaces:**
- Consumes: `ACCEPTED_ATTACHMENT_EXTENSIONS`, `MAX_ATTACHMENTS_PER_UPLOAD`, `DocumentAttachmentRow`, `validateAttachmentFiles`, `formatFileSize`, `resolveFileAccessUrl`, `parseRequirementsText`, `formatRequirementsText`, `buildTemplateStoragePath`, `ATTACHMENT_BUCKET`, `normalizeAllowedActions` from `src/lib/attachments.ts`.
- Produces:
  - `FileUploadField` (`src/components/FileUploadField.tsx`): props `{ files: File[]; onChange: (files: File[]) => void; required?: boolean; maxFiles?: number; label?: string; helperText?: string; disabled?: boolean; error?: string | null }`
  - `AttachmentList` (`src/components/AttachmentList.tsx`): props `{ attachments: DocumentAttachmentRow[]; emptyMessage?: string; highlightRelease?: boolean }`

- [ ] **Step 1: Read `impeccable/reference/craft-floor.md` before editing UI files**

Read `/data/data/com.termux/files/home/.gemini/config/skills/impeccable/reference/craft-floor.md` per the `impeccable` skill setup rule before writing UI components.

- [ ] **Step 2: Create `src/components/FileUploadField.tsx` and `src/components/AttachmentList.tsx`**

- `FileUploadField`: Accessible tap/drag-and-drop file selector using a hidden `<input type="file" multiple accept={ACCEPTED_ATTACHMENT_EXTENSIONS} />`, validating newly added files with `validateAttachmentFiles`, surfacing inline validation messages, rendering compact mobile-safe file rows (`truncate` filename, `formatFileSize`, remove button with `aria-label`), and respecting `disabled` / `maxFiles`.
- `AttachmentList`: Renders attachments grouped or badged by `category` (`Released Document` in a highlighted emerald/primary callout when `highlightRelease && att.category === "release"`, `Resubmission`, `Initial Submission`), showing uploader name/role, formatted file size, relative/formatted timestamp, and a **View / Download** button that calls `resolveFileAccessUrl` and opens in a new tab (`window.open(url, "_blank", "noopener,noreferrer")`) with loading spinner and inline error toast/alert if the file cannot be opened.

- [ ] **Step 3: Extend `src/app/admin/document-types/page.tsx` and fix `allowed_actions` display in `src/app/admin/workflows/page.tsx`**

- In `src/app/admin/document-types/page.tsx`:
  - Add **Requirements / Form** column in the table showing requirement count badge, `Required upload` / `Optional upload` badge, and a clickable template badge if `template_file_path` is set.
  - In the Add/Edit `DialogContent` (`max-h-[90vh] overflow-y-auto sm:max-w-lg` for mobile viewports):
    - Add **Requirements checklist** `<Textarea>` (one item per line, parsed via `parseRequirementsText`).
    - Add **Require file attachment on submission** `<Switch>` (`requires_attachment`).
    - Add **Blank form template (optional)**: shows current `template_file_name` with Preview & Remove buttons, plus file input (`.pdf,.doc,.docx,.html`) that uploads to `ATTACHMENT_BUCKET` at `buildTemplateStoragePath(docTypeId, file.name)` and saves `template_file_name` + `template_file_path`.
- In `src/app/admin/workflows/page.tsx`:
  - Replace `Object.entries(step.allowed_actions).filter(([, v]) => v).map(([k]) => ...)` with `normalizeAllowedActions(step.allowed_actions).map((k) => ...)` so array-based `allowed_actions` render action names (`receive`, `start review`, etc.) instead of `"0"`, `"1"`, `"2"`.

- [ ] **Step 4: Run `npm test` and `npm run type-check` to verify Task 3 passes**

Run: `npm test && npm run type-check`
Expected: PASS with 0 errors.

---

### Task 4: Student New Request & Student Request Detail (Templates, Uploads, and Online Resubmission)

**Files:**
- Modify: `src/app/student/requests/new/page.tsx`
- Modify: `src/app/student/requests/[id]/page.tsx`

**Interfaces:**
- Consumes: `FileUploadField`, `AttachmentList`, and helpers from `src/lib/attachments.ts` (`ATTACHMENT_BUCKET`, `validateAttachmentFiles`, `buildAttachmentStoragePath`, `resolveFileAccessUrl`, `DocumentAttachmentRow`).

- [ ] **Step 1: Update `src/app/student/requests/new/page.tsx` with requirements callout, template download, saved `purpose`/`additional_info`, and attachment upload**

- Extend `DocumentType` state type with `requirements?: string[] | null`, `requires_attachment?: boolean`, `template_file_name?: string | null`, `template_file_path?: string | null`.
- Derive `selectedDocType = documentTypes.find((t) => t.id === selectedDocTypeId)` during render (no extra `useEffect`).
- Below the **Document Category** `<Select>`, when `selectedDocType` is chosen, render a clean **Requirements & Blank Form** card:
  - Displays `selectedDocType.description` if present.
  - Renders bulleted checklist items from `Array.isArray(selectedDocType.requirements) ? selectedDocType.requirements : []` (or `"No additional supporting documents required unless applicable."`).
  - When `selectedDocType.template_file_path` is present, renders a **Download Blank Form** button (`resolveFileAccessUrl` -> `window.open`) with `selectedDocType.template_file_name || "Blank Form"`.
- Render `<FileUploadField>` under `Additional Information` with `required={Boolean(selectedDocType?.requires_attachment)}`.
- In `onSubmit` (before inserting into `documents`!):
  - Check `selectedDocType?.requires_attachment && selectedFiles.length === 0` -> surface form error `"Please attach the required form or supporting document(s) before submitting."` and abort.
  - Check `selectedFiles.length > 0 && validateAttachmentFiles(selectedFiles)` -> surface error and abort.
  - Insert `documents` row **including** `purpose: values.purpose.trim()` and `additional_info: values.additional_info?.trim() || null`.
  - Upload each file in `selectedFiles` to `ATTACHMENT_BUCKET` via `buildAttachmentStoragePath(document.id, file.name)` and insert `document_attachments` rows (`category: "submission"`, `uploaded_by: profile.id`, `uploader_role: "student"`).
  - Include `values.purpose.trim()` in the initial `document_logs` `public_remarks` (`Submitted request: ${values.purpose.trim()}`).

- [ ] **Step 2: Update `src/app/student/requests/[id]/page.tsx` with request details, attachments/released files, and online resubmission**

- Fetch `document_attachments (*, uploaded_by_profile:profiles!document_attachments_uploaded_by_fkey ( full_name, role ))` in `Promise.all` alongside workflow steps and logs (`vercel-react-best-practices` `async-parallel`). Note: if Supabase alias syntax differs from `localClient`, select `*` from `document_attachments` ordered by `created_at` desc and map uploader label from `att.uploaded_by_profile?.full_name` or `getRoleLabel(att.uploader_role)` so both modes work without alias parsing fragility!
- Display `document.purpose` and `document.additional_info` inside the **Document Information** card when present.
- When `document.current_status === "returned" || document.current_status === "additional_info_requested"`, render a prominent **Action Needed: Update & Resubmit** card at the top:
  - Shows the latest reviewer remark (`logs[0]?.public_remarks || logs[0]?.internal_remarks`).
  - If the document's `document_types` has a `template_file_path`, provides a quick **Download Blank Form** link right in the card as well.
  - Includes a **Response / Notes** `<Textarea>`, `<FileUploadField>`, and **Resubmit Request** button that validates files + non-empty response (or at least one new file), uploads any attached files (`category: "resubmission"`), calls `supabase.rpc("resubmit_document", { p_document_id: document.id, p_remarks: responseRemarks.trim() || "Uploaded requested attachment(s)", p_user_id: profile?.id })`, and reloads the page state cleanly.
- Render an **Attachments & Released Documents** card with `<AttachmentList attachments={attachments} highlightRelease emptyMessage="No files attached to this request yet." />`.

- [ ] **Step 3: Run `npm test` and `npm run type-check` to verify Task 4 passes**

Run: `npm test && npm run type-check`
Expected: PASS with 0 errors.

---

### Task 5: Staff Document Detail (Request Details, Attachment Viewing, Remarks Enforcement, and Release Upload) & Final Verification

**Files:**
- Modify: `src/components/DocumentDetailPage.tsx`

**Interfaces:**
- Consumes: `FileUploadField`, `AttachmentList`, `normalizeAllowedActions`, `ATTACHMENT_BUCKET`, `validateAttachmentFiles`, `buildAttachmentStoragePath`, `DocumentAttachmentRow` from `src/lib/attachments.ts`.

- [ ] **Step 1: Update `src/components/DocumentDetailPage.tsx` for reviewer visibility, normalized actions, and release file attachment**

- Replace `getAllowedActions()` body so it uses `normalizeAllowedActions(currentStep.allowed_actions)` when `currentStep?.allowed_actions` is non-null (falling back to `roleActions[profile?.role || ""] || []` only when `currentStep?.allowed_actions == null`).
- Fetch `document_attachments` in parallel (`Promise.all`) inside `loadDocument` ordered by `created_at` descending.
- Display `document.purpose` and `document.additional_info` in a dedicated full-width section inside the **Document Information** card so reviewers immediately see the student's purpose and notes.
- Render an **Attachments** card displaying `<AttachmentList attachments={attachments} highlightRelease emptyMessage="No supporting files attached by the student." />`.
- Update `requiresRemarks(action)` to return `true` for `"return"`, `"reject"`, and `"request_additional_info"`. For `"return"` and `"request_additional_info"`, require `publicRemarks.trim()` (Message to Student) with inline dialog error feedback (replacing browser `alert(...)` with clean inline error text inside the dialog!).
- When `showActionDialog === "release"`, render `<FileUploadField maxFiles={3} label="Attach Released / Approved Document (Optional)" helperText="Upload the signed permit, form, or clearance copy so the student can download it online." ... />` inside the dialog. On confirm: validate any selected release files first, upload them to `ATTACHMENT_BUCKET` (`category: "release"`, `uploaded_by: profile.id`, `uploader_role: profile.role`), then call `transition_document`, and re-fetch document + logs + attachments so UI updates immediately without needing a hard browser reload.

- [ ] **Step 2: Run full test suite, typecheck, and production build**

Run: `npm test && npm run type-check && npm run build`
Expected: All unit/workflow tests PASS, `tsc --noEmit` exits 0, and `next build` succeeds cleanly.
