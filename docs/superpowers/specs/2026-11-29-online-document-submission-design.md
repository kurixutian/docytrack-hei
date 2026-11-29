# Online Document Submission & Requirements Flow (Design Spec)

## 1. Intent and Why

DocuTrack HEI currently lets students submit a basic request record and track its workflow status online, **but** students cannot complete real university transactions without walking into campus offices because:
1. Students do not see per-category requirements or have anywhere inside the app to download blank forms that require external signatures (e.g., an instructor-signed *INC Grade Completion* form).
2. Students cannot upload filled forms or supporting files (grade slips, study loads, IDs).
3. `purpose` and `additional_info` entered on `/student/requests/new` are currently discarded upon submission, so reviewers never see what the student requested.
4. When a reviewer selects **Return** (`returned`) or **Request Additional Info** (`additional_info_requested`), students have no online way to upload missing/corrected files and resubmit, and `transition_document` mistakenly advances `current_step_id` instead of holding at the current step.
5. When the Registrar marks a request **Released** (`released`), there is no way to attach the final approved/signed digital copy for the student to download online.

This design closes the walk-in loop end-to-end so students, Department Chairs, College Deans, Registrars, and System Admins can run paperless or hybrid form-based academic requests completely online in **both** Local Mode (`NEXT_PUBLIC_LOCAL_MODE=true`) and Supabase.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Per-Category Requirements & Blank Form Templates:** Let each `document_types` record define a list of required documents/instructions (`requirements`), whether at least one file upload is mandatory on initial submission (`requires_attachment`), and an optional downloadable blank form template (`template_file_name`, `template_file_path`).
- **Out-of-the-Box HEI Templates & Checklists:** Seed all 7 default HEI document types with realistic Philippine university requirements and printable/downloadable blank HTML/PDF-ready form templates (served from `public/templates/` or uploaded by Admins) so the demo works immediately without manual admin setup.
- **Persist Request Details:** Store `purpose` and `additional_info` on `documents` and display them on both student and staff document detail views.
- **Online File Attachments Across Lifecycle:**
  - **Initial Submission:** Students attach supporting documents / filled forms on `/student/requests/new`.
  - **Online Follow-up / Resubmission:** When `current_status` is `returned` or `additional_info_requested`, students see the reviewer's remarks on `/student/requests/[id]`, attach additional/revised files, add a response note, and click **Resubmit Request** (`resubmit_document` RPC) to return the request to active review at the current step.
  - **Online Release:** When executing the `release` action on `DocumentDetailPage`, staff (Registrar / Admin) can optionally attach the final released/signed document so the student can download it from `/student/requests/[id]`.
- **Dual Data Layer Parity:** Keep Supabase (SQL migration + Storage + RLS + `src/types/database.ts`) and Local Mode (`src/lib/supabase/mockData.ts` + `src/lib/supabase/localClient.ts` + IndexedDB blob storage) working identically.

### Non-Goals
- In-browser PDF editing, annotation, or cryptographic e-signature drawing canvases.
- Dynamic custom form-builder schemas per document type (Option 2).
- Malware scanning, OCR, or server-side PDF watermarking.

### Anti-Goals (Failure Modes to Avoid)
- **Storing file bytes in `localStorage`:** Base64-encoding PDFs into `localStorage` (`docytrack_local_db_v1`) would hit the browser's ~5 MB quota after 1–2 uploads. Local Mode file blobs **must** live in IndexedDB (`docytrack_local_files_v1`), keeping only lightweight metadata rows in `localStorage`.
- **Dead download links in Local Mode:** Clicking "Download Blank Form" or "View Attachment" must open/download a real file in both Local Mode and Supabase, never a broken `/uploads/...` 404.
- **Forcing uploads when none are needed:** File upload on New Request is only required when `selectedDocType.requires_attachment === true`; otherwise attachments are optional.
- **Exposing student attachments on public lookup:** Public tracking (`/track`) remains metadata/status-only and never exposes `purpose`, `additional_info`, or `document_attachments`.

---

## 3. Constraints

- **Stack:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Radix UI (`src/components/ui/`).
- **Dual Backend Rule (`AGENTS.md`):** Every new table, column, RPC, and storage call must work in both `src/lib/supabase/localClient.ts` and real Supabase (`supabase/migrations/004_online_document_submission.sql`).
- **Mobile Responsiveness (`AGENTS.md`):** File upload dropzones, attachment cards, requirements callouts, and Admin Document Type dialogs must fit cleanly on mobile viewports (`360px` wide) with centered modals and non-overflowing filenames (`truncate`).
- **React Hooks Rule (`AGENTS.md`):** Never place hooks after conditional early returns.
- **File Limits (Builder Default):**
  - Accepted MIME types / extensions: `.pdf`, `.png`, `.jpg`, `.jpeg`, `.doc`, `.docx` (`application/pdf`, `image/png`, `image/jpeg`, `application/msword`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document`).
  - Max file size: **10 MB** per file, up to **5 files** per upload submission.

---

## 4. Approaches Considered

1. **Option 1: Hybrid Requirements + Optional Blank Form Template + File Attachments *(Selected)***
   - Combines per-category requirements checklists, optional downloadable blank templates (for requests needing external signatures), student file uploads, online resubmission on return/info-request, and final released file attachment.
   - *Why selected:* Matches real university workflows, directly solves *"how do students get the blank form to fill out?"*, and closes every walk-in gap end-to-end without over-engineering a dynamic form builder.
2. **Option 2: Custom Dynamic Web Fields per Document Type + Supporting Upload**
   - Replaces downloadable forms with per-category dynamic JSON form schemas.
   - *Rejected:* High complexity and fails whenever an instructor/adviser outside the app must sign a school form before submission.
3. **Option 3: Simple Generic File Upload Only**
   - Adds a file input without requirements checklists or blank form templates.
   - *Rejected:* Leaves students guessing what to attach and where to obtain blank forms.

---

## 5. Detailed Design

### 5.1 Database Schema & Migrations (`supabase/migrations/004_online_document_submission.sql` & `src/types/database.ts`)

1. **`document_types` table additions:**
   - `requirements JSONB NOT NULL DEFAULT '[]'::jsonb` — ordered array of requirement strings (e.g., `["Accomplished Adding Form signed by Academic Adviser", "Copy of Current Study Load / COR"]`).
   - `requires_attachment BOOLEAN NOT NULL DEFAULT FALSE` — whether students must attach at least one file before submitting.
   - `template_file_name VARCHAR(255) NULL` — display filename for the blank form template (e.g., `"CCS-Adding-of-Subjects-Form.html"` or Admin-uploaded PDF).
   - `template_file_path TEXT NULL` — either a static path starting with `/templates/...` (served from Next.js `public/templates/`) or a storage path in bucket `document-files` (e.g., `templates/<docTypeId>/<timestamp>-<filename>`).

2. **`documents` table additions:**
   - `purpose TEXT NULL` — the student's stated purpose/description from New Request.
   - `additional_info TEXT NULL` — optional additional notes/circumstances from New Request.

3. **New `document_attachments` table:**
   ```sql
   CREATE TYPE attachment_category AS ENUM ('submission', 'resubmission', 'release');

   CREATE TABLE document_attachments (
     id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
     document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
     uploaded_by UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
     uploader_role user_role NOT NULL,
     category attachment_category NOT NULL DEFAULT 'submission',
     file_name VARCHAR(255) NOT NULL,
     file_path TEXT NOT NULL,
     file_size BIGINT NOT NULL,
     mime_type VARCHAR(150) NOT NULL,
     created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
   );
   CREATE INDEX idx_document_attachments_document_id ON document_attachments(document_id);
   CREATE INDEX idx_document_attachments_uploaded_by ON document_attachments(uploaded_by);
   ```
   - **RLS Policies on `document_attachments` (using `(select auth.uid())` initplan caching per `supabase-postgres-best-practices`):**
     - `SELECT`: `can_access_document((select auth.uid()), document_id)` (reuses existing access helper covering owning student, assigned department chair, college dean in same college, registrar, and system admin).
     - `INSERT`:
       - Students can insert rows with `category IN ('submission', 'resubmission')`, `uploaded_by = (select auth.uid())`, `uploader_role = 'student'` when they own `document_id` and `documents.current_status IN ('submitted', 'returned', 'additional_info_requested')`.
       - Staff (`department_chair`, `college_dean`, `university_registrar`, `system_admin`) with `can_access_document((select auth.uid()), document_id)` can insert rows with `category = 'release'` and `uploaded_by = (select auth.uid())`.

4. **Supabase Storage Bucket (`document-files`):**
   - Private bucket `document-files` (10 MB limit).
   - Path convention:
     - Request attachments: `requests/<document_id>/<uuid>-<sanitized_file_name>`
     - Admin-uploaded blank templates: `templates/<document_type_id>/<uuid>-<sanitized_file_name>`
   - Storage RLS policies:
     - `templates/*`: authenticated `SELECT` for all logged-in users; `INSERT`/`UPDATE`/`DELETE` restricted to `is_admin(auth.uid())`.
     - `requests/<document_id>/*`: authenticated `SELECT` and `INSERT` gated by `can_access_document(auth.uid(), (storage.foldername(name))[2]::uuid)`.

5. **Workflow RPC Fixes & Additions:**
   - **Update `transition_document` (SQL + `localClient.ts`):**
     - Require non-empty remarks when `p_action IN ('return', 'reject', 'request_additional_info')` (using either `p_public_remarks` or `p_internal_remarks`, ensuring `p_public_remarks` falls back to `p_internal_remarks` on `return` / `request_additional_info` if `p_public_remarks` is blank so the student sees what is needed).
     - When `p_action IN ('return', 'request_additional_info')`, keep `current_step_id = v_document.current_step_id` and `current_department_id = v_document.current_department_id` instead of advancing to `v_next_step`.
   - **New `resubmit_document(p_document_id UUID, p_remarks TEXT)` RPC (SQL + `localClient.ts`):**
     - Verifies the caller is the owning student of `p_document_id` and `current_status IN ('returned', 'additional_info_requested')`.
     - Restores `current_status` to `'under_review'` (if `current_step.step_order > 1` or step was already in review) or `'submitted'` (if still at step 1 before review), preserving `current_step_id` and `current_department_id`.
     - Inserts a `document_logs` entry (`action_taken = 'submit'`, `previous_status`, `new_status`, `public_remarks = p_remarks`, `internal_remarks = 'Student resubmitted with updated information/attachments'`).
     - Sends a notification to active staff assigned to the current step/department.
   - **Fix `allowed_actions` normalization (`DocumentDetailPage.tsx` & `admin/workflows/page.tsx`):**
     - Support both JSON array format (`["receive", "start_review", ...]`, used in `mockData.ts`) and boolean map format (`{"receive": true, ...}`) via a shared helper `normalizeAllowedActions(allowed_actions)` so all step actions work reliably in both modes.

---

### 5.2 Local Mode Storage & Seeded Templates (`localClient.ts`, `mockData.ts`, `public/templates/`)

- **IndexedDB File Store (`src/lib/supabase/localFileStore.ts`):**
  - Lightweight IndexedDB helper storing `{ key: "${bucket}/${path}", blob: Blob, fileName: string, mimeType: string, updatedAt: number }`.
  - Extend `localClient.storage.from(bucket)` with:
    - `upload(path, file, options?)`: saves `file` (`File` / `Blob`) into IndexedDB and returns `{ data: { path }, error: null }`.
    - `createSignedUrl(path, expiresIn)`: if `path` starts with `/templates/`, returns `{ data: { signedUrl: path }, error: null }`; otherwise reads the `Blob` from IndexedDB, creates an object URL (`URL.createObjectURL(blob)`), and returns `{ data: { signedUrl }, error: null }`.
    - `getPublicUrl(path)`: handles `/templates/...` static URLs cleanly.
    - `remove(paths)`: deletes keys from IndexedDB.
- **Unified Attachment Helper (`src/lib/attachments.ts`):**
  - `openOrDownloadFile(supabase, bucket, path, fileName)`: resolves static `/templates/...` paths directly and storage paths via `createSignedUrl`, triggering preview in a new tab (for PDF/images/HTML) or download.
- **Seeded Blank Templates & Checklists (`public/templates/` + `mockData.ts`):**
  - Provide clean, printable university form templates in `public/templates/` (e.g., `adding-subjects-form.html`, `dropping-subjects-form.html`, `shifting-application-form.html`, `inc-completion-form.html`, `inc-removal-form.html`, `graduation-clearance-form.html`, `overload-permit-form.html` — styled with `@media print` and a "Print / Save as PDF" banner so students can actually open, print/save as PDF, and test uploading right away!).
  - Seed `mockData.ts` (and SQL migration `UPDATE` for existing default `document_types`) with realistic `requirements`, `requires_attachment`, and `template_file_path` values:
    - Example (*Completion of Incomplete (INC) Grades*): `requires_attachment: true`, `template_file_path: "/templates/inc-completion-form.html"`, `requirements: ["Accomplished INC Completion Form signed by Subject Instructor", "Copy of Grade Slip showing INC mark"]`.
    - Example (*Overload Permit*): `requires_attachment: true`, `template_file_path: "/templates/overload-permit-form.html"`, `requirements: ["Accomplished Overload Permit Form", "Copy of Curriculum Checklist / Evaluation", "Latest Copy of Grades"]`.
  - Update `getLocalDB()` in `localClient.ts` so existing `localStorage` `document_types` entries automatically backfill missing `requirements`, `requires_attachment`, `template_file_name`, and `template_file_path` fields from defaults without wiping user-created requests.

---

### 5.3 User Interfaces & Flows

1. **Admin → Document Types (`src/app/admin/document-types/page.tsx`)**
   - Add table columns/indicators showing whether a type has a **Blank Form** badge and **Attachment Required** status.
   - In the Add/Edit Document Type dialog (responsive, scrollable if needed on mobile):
     - **Requirements Checklist:** Multi-line textarea (one requirement per line, stored as `string[]`).
     - **Require file attachment on submission:** `Switch` (`requires_attachment`).
     - **Blank Form Template (Optional):** Show current template filename with View & Remove buttons, plus file input to upload/replace a blank form template (`.pdf`, `.doc`, `.docx`, `.html`).

2. **Student → New Request (`src/app/student/requests/new/page.tsx`)**
   - When the student selects a **Document Category**:
     - Render a **Requirements & Blank Form** callout card right under the selector:
       - Lists each item in `selectedDocType.requirements` (or `"No additional documents required"` if empty).
       - If `selectedDocType.template_file_path` exists, displays a prominent **"Download Blank Form (`template_file_name`)"** button.
   - Persist `purpose` and `additional_info` into `documents.insert(...)` AND include `purpose` in the initial `document_logs` `public_remarks` summary.
   - Add a **Supporting Documents / Filled Forms** upload section:
     - Shows `(Required)` if `selectedDocType.requires_attachment` else `(Optional)`.
     - Drag-and-drop / tap-to-select file picker accepting PDF, JPG, PNG, DOC/DOCX (max 10 MB each, up to 5 files).
     - Lists selected files with file size and a remove (`X`) button before submission.
     - Validates `requires_attachment` before submitting; uploads files to `document-files` and inserts `document_attachments` rows (`category: 'submission'`).

3. **Student → Request Detail (`src/app/student/requests/[id]/page.tsx`)**
   - Display **Request Details** (`purpose` and `additional_info`) inside the Document Information card.
   - Add an **Attachments & Released Files** card:
     - Groups/badges attachments clearly: **Released Document** (highlighted at top with Download button when `category === 'release'`), **Your Submitted Files** (`submission` / `resubmission`).
   - Add an **Action Required: Respond / Upload Missing Files** card whenever `document.current_status` is `'returned'` or `'additional_info_requested'`:
     - Highlights the latest reviewer `public_remarks` explaining what needs to be fixed or provided.
     - Provides a response note textarea + file upload picker + **Resubmit Request** button (uploads new `resubmission` attachments and calls `resubmit_document`).

4. **Staff (Dept Chair / Dean / Registrar / Admin) → Document Detail (`src/components/DocumentDetailPage.tsx`)**
   - Display the student's **Purpose / Description** and **Additional Information** prominently in the Document Information card.
   - Add an **Attachments** card listing all `submission`, `resubmission`, and `release` files with uploader role badge, timestamp, file size, and **View / Download** button.
   - In the Action Dialog:
     - Require remarks for `request_additional_info` (in addition to `return` and `reject`), and make **Message to Student (`public_remarks`)** required on `return` and `request_additional_info` so students always receive clear instructions.
     - When `showActionDialog === 'release'`, show an optional **"Attach Released / Approved Document"** file picker so the Registrar can upload the final signed/issued document right as they release the request.

---

## 6. What Is Left to the Builder

- Exact Tailwind styling, icons (`Download`, `Paperclip`, `Upload`, `FileCheck2`), and empty-state copy, following DocuTrack HEI's existing forest-green (`#294a42`) and card visual language.
- Exact wording of the 7 seeded printable HTML form templates in `public/templates/`.
- Helper decomposition (`src/lib/attachments.ts`, `src/lib/supabase/localFileStore.ts`) and component extraction if `new/page.tsx` or `DocumentDetailPage.tsx` grows large.
