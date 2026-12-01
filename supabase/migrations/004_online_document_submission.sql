-- 004_online_document_submission.sql
-- Online Document Submission, Requirements, Printable Blank Templates, Attachments, and Step-Preserving Return/Resubmit Flow

-- 1. Extend document_types with requirements, attachment rule, and blank template metadata
ALTER TABLE document_types
  ADD COLUMN IF NOT EXISTS requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS requires_attachment BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS template_file_name VARCHAR(255),
  ADD COLUMN IF NOT EXISTS template_file_path TEXT;

-- Backfill anon column grants on document_types if needed (keep public tracking safe while authenticated users already have SELECT)
GRANT SELECT (
  id,
  type_name,
  description,
  requirements,
  requires_attachment,
  template_file_name,
  template_file_path
) ON document_types TO anon;

-- 2. Extend documents with structured request details
ALTER TABLE documents
  ADD COLUMN IF NOT EXISTS purpose TEXT,
  ADD COLUMN IF NOT EXISTS additional_info TEXT;

-- 3. Create attachment_category enum (idempotent)
DO $$
BEGIN
  CREATE TYPE attachment_category AS ENUM ('submission', 'resubmission', 'review', 'release');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 4. Create document_attachments table and index foreign keys
CREATE TABLE IF NOT EXISTS document_attachments (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  uploaded_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
  uploader_role user_role NOT NULL,
  category attachment_category NOT NULL DEFAULT 'submission',
  file_name VARCHAR(255) NOT NULL,
  file_path TEXT NOT NULL,
  file_size BIGINT NOT NULL CHECK (file_size > 0),
  mime_type VARCHAR(150) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_document_attachments_document_id
  ON document_attachments(document_id);

CREATE INDEX IF NOT EXISTS idx_document_attachments_uploaded_by
  ON document_attachments(uploaded_by);

GRANT SELECT, INSERT ON document_attachments TO authenticated;

-- 5. Enable RLS on document_attachments with (select auth.uid()) initplan caching
ALTER TABLE document_attachments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view attachments for accessible documents" ON document_attachments;
CREATE POLICY "Users can view attachments for accessible documents" ON document_attachments
  FOR SELECT TO authenticated
  USING (
    can_access_document((select auth.uid()), document_id)
  );

DROP POLICY IF EXISTS "Students can insert submission and resubmission attachments" ON document_attachments;
CREATE POLICY "Students can insert submission and resubmission attachments" ON document_attachments
  FOR INSERT TO authenticated
  WITH CHECK (
    uploaded_by = (select auth.uid())
    AND uploader_role = 'student'
    AND category IN ('submission', 'resubmission')
    AND can_access_document((select auth.uid()), document_id)
  );

DROP POLICY IF EXISTS "Staff can insert release attachments" ON document_attachments;
DROP POLICY IF EXISTS "Staff can insert reviewed or release attachments" ON document_attachments;
CREATE POLICY "Staff can insert reviewed or release attachments" ON document_attachments
  FOR INSERT TO authenticated
  WITH CHECK (
    uploaded_by = (select auth.uid())
    AND uploader_role IN ('department_chair', 'college_dean', 'university_registrar', 'system_admin')
    AND category IN ('review', 'release')
    AND can_access_document((select auth.uid()), document_id)
    AND EXISTS (
      SELECT 1
      FROM documents d
      JOIN workflow_steps ws ON ws.id = d.current_step_id
      JOIN profiles p ON p.id = (select auth.uid())
      WHERE d.id = document_attachments.document_id
        AND (p.role = 'system_admin' OR ws.assigned_role = p.role)
    )
  );

-- 6. Seed private storage bucket document-files and storage policies on storage.objects
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('document-files', 'document-files', false, 10485760)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Authenticated users can view blank templates" ON storage.objects;
CREATE POLICY "Authenticated users can view blank templates" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'document-files'
    AND (storage.foldername(name))[1] = 'templates'
    AND (select auth.uid()) IS NOT NULL
  );

DROP POLICY IF EXISTS "Admins can manage blank templates" ON storage.objects;
CREATE POLICY "Admins can manage blank templates" ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id = 'document-files'
    AND (storage.foldername(name))[1] = 'templates'
    AND is_admin((select auth.uid()))
  )
  WITH CHECK (
    bucket_id = 'document-files'
    AND (storage.foldername(name))[1] = 'templates'
    AND is_admin((select auth.uid()))
  );

DROP POLICY IF EXISTS "Users can view accessible request files" ON storage.objects;
CREATE POLICY "Users can view accessible request files" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'document-files'
    AND (storage.foldername(name))[1] = 'requests'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND can_access_document((select auth.uid()), ((storage.foldername(name))[2])::uuid)
  );

DROP POLICY IF EXISTS "Users can upload request files to accessible documents" ON storage.objects;
CREATE POLICY "Users can upload request files to accessible documents" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'document-files'
    AND (storage.foldername(name))[1] = 'requests'
    AND (storage.foldername(name))[2] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    AND can_access_document((select auth.uid()), ((storage.foldername(name))[2])::uuid)
  );

DROP POLICY IF EXISTS "Uploaders and admins can delete request files" ON storage.objects;
CREATE POLICY "Uploaders and admins can delete request files" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'document-files'
    AND (storage.foldername(name))[1] = 'requests'
    AND (
      owner_id = ((select auth.uid()))::text
      OR is_admin((select auth.uid()))
    )
  );

-- 7. Ensure workflow_steps step 4 (Received by College Dean) and step 7 (Registrar Final Review) allow request_additional_info (and return on step 7 if needed)
UPDATE workflow_steps
SET allowed_actions = CASE
  WHEN jsonb_typeof(allowed_actions) = 'array' THEN
    CASE
      WHEN NOT (allowed_actions ? 'request_additional_info')
        THEN allowed_actions || '["request_additional_info"]'::jsonb
      ELSE allowed_actions
    END
  WHEN jsonb_typeof(allowed_actions) = 'object' THEN
    allowed_actions || '{"request_additional_info": true}'::jsonb
  ELSE allowed_actions
END
WHERE step_order IN (4, 7)
  AND allowed_actions IS NOT NULL;

UPDATE workflow_steps
SET allowed_actions = CASE
  WHEN jsonb_typeof(allowed_actions) = 'array' THEN
    CASE
      WHEN NOT (allowed_actions ? 'return')
        THEN allowed_actions || '["return"]'::jsonb
      ELSE allowed_actions
    END
  WHEN jsonb_typeof(allowed_actions) = 'object' THEN
    allowed_actions || '{"return": true}'::jsonb
  ELSE allowed_actions
END
WHERE step_order = 7
  AND allowed_actions IS NOT NULL;

-- Keep receipt and review as separate progress stages in the standard routes.
UPDATE workflow_steps SET allowed_actions = '["receive", "return", "request_additional_info"]'::jsonb
WHERE assigned_role = 'department_chair' AND step_name = 'Received by Department';
UPDATE workflow_steps SET allowed_actions = '["start_review", "endorse", "forward", "return", "request_additional_info"]'::jsonb
WHERE assigned_role = 'department_chair' AND step_name = 'Under Review';
UPDATE workflow_steps SET allowed_actions = '["receive", "return", "request_additional_info"]'::jsonb
WHERE assigned_role = 'college_dean' AND step_name = 'Received by College Dean';
UPDATE workflow_steps SET allowed_actions = '["start_review", "approve", "reject", "forward", "return", "request_additional_info"]'::jsonb
WHERE assigned_role = 'college_dean' AND step_name = 'Dean Action Taken';

-- 8. Seed standard document_types with requirements, requires_attachment, template_file_name, and template_file_path
UPDATE document_types
SET
  requirements = '["Accomplished and signed Adding of Subjects Form (instructor and program adviser signatures)", "Current Semester Certificate of Registration (COR)", "Copy of latest evaluation / study load"]'::jsonb,
  requires_attachment = TRUE,
  template_file_name = 'adding-subjects-form.html',
  template_file_path = '/templates/adding-subjects-form.html'
WHERE type_name = 'Adding of Subjects';

UPDATE document_types
SET
  requirements = '["Accomplished and signed Dropping of Subjects Form (subject instructor and academic adviser signatures)", "Current Semester Certificate of Registration (COR)", "Written justification or supporting note if dropping after midterm"]'::jsonb,
  requires_attachment = TRUE,
  template_file_name = 'dropping-subjects-form.html',
  template_file_path = '/templates/dropping-subjects-form.html'
WHERE type_name = 'Dropping of Subjects';

UPDATE document_types
SET
  requirements = '["Accomplished Shifting Application Form signed by student and academic adviser", "True Copy of Grades (TCG) / Transcript evaluation", "Letter of intent addressed to the receiving Department Chair and College Dean"]'::jsonb,
  requires_attachment = TRUE,
  template_file_name = 'shifting-application-form.html',
  template_file_path = '/templates/shifting-application-form.html'
WHERE type_name = 'Shifting Application';

UPDATE document_types
SET
  requirements = '["Accomplished INC Completion Form signed by the subject instructor", "Official Receipt of Completion Fee (if applicable)", "Class card or proof of original INC grade"]'::jsonb,
  requires_attachment = TRUE,
  template_file_name = 'inc-completion-form.html',
  template_file_path = '/templates/inc-completion-form.html'
WHERE type_name = 'Completion of Incomplete (INC) Grades';

UPDATE document_types
SET
  requirements = '["Accomplished INC Removal Examination Permit & Report Form signed by the instructor", "Official Receipt of Removal Examination Fee", "Copy of grade slip showing the INC mark"]'::jsonb,
  requires_attachment = TRUE,
  template_file_name = 'inc-removal-form.html',
  template_file_path = '/templates/inc-removal-form.html'
WHERE type_name = 'Removal of Incomplete (INC) Grades';

UPDATE document_types
SET
  requirements = '["Evaluated curriculum checklist / candidacy verification", "Library, Laboratory, and Student Affairs clearance (optional upload if pre-signed)", "Official Receipt of Graduation Fee (if available)"]'::jsonb,
  requires_attachment = FALSE,
  template_file_name = 'graduation-clearance-form.html',
  template_file_path = '/templates/graduation-clearance-form.html'
WHERE type_name = 'Graduation Clearance';

UPDATE document_types
SET
  requirements = '["Accomplished Overload Permit Form signed by academic adviser", "Copy of curriculum checklist showing remaining units to graduate", "True Copy of Grades (TCG) from previous semester"]'::jsonb,
  requires_attachment = TRUE,
  template_file_name = 'overload-permit-form.html',
  template_file_path = '/templates/overload-permit-form.html'
WHERE type_name = 'Overload Permit';

-- 9. Update transition_document to preserve step/department on return & request_additional_info and enforce remarks
CREATE OR REPLACE FUNCTION transition_document(
  p_document_id UUID,
  p_action document_action,
  p_user_id UUID DEFAULT NULL,
  p_internal_remarks TEXT DEFAULT NULL,
  p_public_remarks TEXT DEFAULT NULL,
  p_destination_department_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_document RECORD;
  v_user_role user_role;
  v_user_department_id UUID;
  v_user_college VARCHAR(255);
  v_current_step RECORD;
  v_next_step RECORD;
  v_new_status document_status;
  v_origin_department_id UUID;
  v_destination_department_id UUID := p_destination_department_id;
  v_allowed_actions JSONB;
  v_acting_user_id UUID;
  v_effective_remarks TEXT;
  v_public_remarks_final TEXT;
  v_target_step_id UUID;
  v_target_department_id UUID;
BEGIN
  -- Determine acting user securely: enforce auth.uid() when called from Supabase Auth
  v_acting_user_id := COALESCE(auth.uid(), p_user_id);
  IF v_acting_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: User authentication required';
  END IF;

  -- Block callers from impersonating another user unless caller is system_admin
  IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND auth.uid() <> p_user_id THEN
    IF NOT is_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Unauthorized: Cannot execute transition on behalf of another user';
    END IF;
    v_acting_user_id := p_user_id;
  END IF;

  -- Get user info
  SELECT role, department_id, college INTO v_user_role, v_user_department_id, v_user_college
  FROM profiles WHERE id = v_acting_user_id;

  -- Get document
  SELECT * INTO v_document FROM documents WHERE id = p_document_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document not found';
  END IF;

  -- Get current workflow step
  SELECT * INTO v_current_step FROM workflow_steps WHERE id = v_document.current_step_id;

  -- Verify user can access this document
  IF NOT can_access_document(v_acting_user_id, p_document_id) THEN
    RAISE EXCEPTION 'Unauthorized: Cannot access this document';
  END IF;

  IF v_user_role IS DISTINCT FROM 'system_admin' AND v_current_step.assigned_role IS DISTINCT FROM v_user_role THEN
    RAISE EXCEPTION 'This document is assigned to another office';
  END IF;

  IF p_action = 'start_review' AND v_document.current_status <> 'received' THEN
    RAISE EXCEPTION 'Receive the document before starting review';
  END IF;
  IF p_action = 'endorse' AND v_document.current_status <> 'under_review' THEN
    RAISE EXCEPTION 'Start review before endorsing the document';
  END IF;
  IF p_action = 'approve' AND v_user_role = 'college_dean' AND v_document.current_status <> 'under_review' THEN
    RAISE EXCEPTION 'Start review before approving the document';
  END IF;

  -- Check if action is allowed for current step (supports both JSON array and JSON object map)
  IF v_current_step.allowed_actions IS NOT NULL THEN
    v_allowed_actions := v_current_step.allowed_actions;
    IF jsonb_typeof(v_allowed_actions) = 'array' THEN
      IF NOT (v_allowed_actions ? p_action::TEXT) THEN
        RAISE EXCEPTION 'Action not allowed at current workflow step';
      END IF;
    ELSIF jsonb_typeof(v_allowed_actions) = 'object' THEN
      IF COALESCE((v_allowed_actions ->> p_action::TEXT)::BOOLEAN, FALSE) IS NOT TRUE THEN
        RAISE EXCEPTION 'Action not allowed at current workflow step';
      END IF;
    END IF;
  END IF;

  -- Determine new status based on action
  CASE p_action
    WHEN 'receive' THEN v_new_status := 'received';
    WHEN 'start_review' THEN v_new_status := 'under_review';
    WHEN 'endorse' THEN v_new_status := 'endorsed';
    WHEN 'forward' THEN v_new_status := 'forwarded';
    WHEN 'return' THEN v_new_status := 'returned';
    WHEN 'request_additional_info' THEN v_new_status := 'additional_info_requested';
    WHEN 'approve' THEN v_new_status := 'approved';
    WHEN 'reject' THEN v_new_status := 'rejected';
    WHEN 'release' THEN v_new_status := 'released';
    WHEN 'archive' THEN v_new_status := 'archived';
    ELSE RAISE EXCEPTION 'Invalid action';
  END CASE;

  -- Validate role permissions for action
  CASE p_action
    WHEN 'receive', 'start_review', 'endorse', 'forward', 'return', 'request_additional_info'
      THEN
      IF v_user_role NOT IN ('department_chair', 'college_dean', 'university_registrar', 'system_admin') THEN
        RAISE EXCEPTION 'Insufficient permissions for this action';
      END IF;
    WHEN 'approve', 'reject', 'release'
      THEN
      IF v_user_role NOT IN ('college_dean', 'university_registrar', 'system_admin') THEN
        RAISE EXCEPTION 'Insufficient permissions for this action';
      END IF;
    WHEN 'archive'
      THEN
      IF v_user_role NOT IN ('university_registrar', 'system_admin') THEN
        RAISE EXCEPTION 'Insufficient permissions for this action';
      END IF;
  END CASE;

  -- Validate department / college scope
  IF v_user_role = 'department_chair' AND v_document.current_department_id != v_user_department_id THEN
    RAISE EXCEPTION 'Cannot act on documents outside your department';
  END IF;

  IF v_user_role = 'college_dean' AND v_document.college != v_user_college THEN
    RAISE EXCEPTION 'Cannot act on documents outside your college';
  END IF;

  -- Require remarks for return, reject, and request_additional_info
  v_effective_remarks := COALESCE(NULLIF(BTRIM(p_internal_remarks), ''), NULLIF(BTRIM(p_public_remarks), ''));
  IF p_action IN ('return', 'reject', 'request_additional_info') AND v_effective_remarks IS NULL THEN
    RAISE EXCEPTION 'Remarks are required for this action';
  END IF;

  -- Ensure student-visible public_remarks falls back to p_internal_remarks on return / request_additional_info
  IF p_action IN ('return', 'request_additional_info') THEN
    v_public_remarks_final := COALESCE(NULLIF(BTRIM(p_public_remarks), ''), NULLIF(BTRIM(p_internal_remarks), ''));
  ELSE
    v_public_remarks_final := p_public_remarks;
  END IF;

  v_origin_department_id := v_document.current_department_id;

  IF p_action IN ('return', 'request_additional_info', 'start_review') THEN
    -- Preserve the current reviewer step when review starts or a request is returned.
    v_target_step_id := v_document.current_step_id;
    v_target_department_id := v_document.current_department_id;
  ELSE
    -- Endorse directly to the Dean and approve directly to the Registrar,
    -- skipping office-only progress checkpoints. Other actions advance one step.
    SELECT * INTO v_next_step
    FROM workflow_steps
    WHERE workflow_id = v_document.workflow_template_id
      AND step_order > COALESCE(v_current_step.step_order, 0)
      AND (p_action <> 'endorse' OR assigned_role = 'college_dean')
      AND (p_action <> 'approve' OR v_user_role <> 'college_dean' OR assigned_role = 'university_registrar')
    ORDER BY step_order
    LIMIT 1;

    IF NOT FOUND AND p_action IN ('endorse', 'approve') THEN
      SELECT * INTO v_next_step
      FROM workflow_steps
      WHERE workflow_id = v_document.workflow_template_id
        AND step_order > COALESCE(v_current_step.step_order, 0)
      ORDER BY step_order
      LIMIT 1;
    END IF;

    v_target_step_id := v_next_step.id;
    v_target_department_id := COALESCE(v_destination_department_id, v_next_step.assigned_department_id, v_document.current_department_id);
  END IF;

  UPDATE documents
  SET
    current_status = v_new_status,
    current_step_id = v_target_step_id,
    current_department_id = v_target_department_id,
    current_handler_id = v_acting_user_id,
    updated_at = NOW(),
    completed_at = CASE WHEN v_new_status IN ('released', 'archived', 'rejected') THEN NOW() ELSE NULL END
  WHERE id = p_document_id;

  -- Create audit log
  INSERT INTO document_logs (
    document_id,
    action_taken,
    previous_status,
    new_status,
    origin_department_id,
    destination_department_id,
    handled_by,
    internal_remarks,
    public_remarks
  ) VALUES (
    p_document_id,
    p_action,
    v_document.current_status,
    v_new_status,
    v_origin_department_id,
    CASE
      WHEN p_action IN ('return', 'request_additional_info', 'start_review') THEN v_document.current_department_id
      ELSE COALESCE(v_destination_department_id, v_next_step.assigned_department_id)
    END,
    v_acting_user_id,
    COALESCE(NULLIF(BTRIM(p_internal_remarks), ''), v_effective_remarks),
    v_public_remarks_final
  );

  -- Create notifications for next step assignees (only when advancing)
  IF p_action NOT IN ('return', 'request_additional_info', 'start_review') AND v_next_step.assigned_role IS NOT NULL THEN
    INSERT INTO notifications (user_id, document_id, title, message)
    SELECT p.id, p_document_id,
      'New Document Assigned',
      'A document (' || v_document.tracking_no || ') has been assigned to you for ' || v_next_step.step_name
    FROM profiles p
    WHERE p.role = v_next_step.assigned_role
      AND (v_next_step.assigned_department_id IS NULL OR p.department_id = v_next_step.assigned_department_id)
      AND (v_next_step.assigned_role <> 'college_dean' OR p.college = v_document.college)
      AND p.is_active = true;
  END IF;

  -- Notify student on status changes
  IF p_action IN ('approve', 'reject', 'release', 'return', 'request_additional_info') THEN
    INSERT INTO notifications (user_id, document_id, title, message)
    SELECT p.id, p_document_id,
      'Document Status Update',
      COALESCE(
        v_public_remarks_final,
        'Your document (' || v_document.tracking_no || ') has been ' || REPLACE(v_new_status::TEXT, '_', ' ') || '.'
      )
    FROM profiles p
    WHERE p.student_id = v_document.student_id;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION transition_document(UUID, document_action, UUID, TEXT, TEXT, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION transition_document(UUID, document_action, UUID, TEXT, TEXT, UUID) TO authenticated;

-- 10. Create resubmit_document RPC for students responding to returned / additional_info_requested documents
CREATE OR REPLACE FUNCTION resubmit_document(
  p_document_id UUID,
  p_remarks TEXT,
  p_user_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_document RECORD;
  v_student_profile RECORD;
  v_current_step RECORD;
  v_acting_user_id UUID;
  v_clean_remarks TEXT;
  v_new_status document_status;
BEGIN
  v_acting_user_id := COALESCE(auth.uid(), p_user_id);
  IF v_acting_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: User authentication required';
  END IF;

  IF auth.uid() IS NOT NULL AND p_user_id IS NOT NULL AND auth.uid() <> p_user_id THEN
    IF NOT is_admin(auth.uid()) THEN
      RAISE EXCEPTION 'Unauthorized: Cannot resubmit on behalf of another user';
    END IF;
    v_acting_user_id := p_user_id;
  END IF;

  v_clean_remarks := NULLIF(BTRIM(p_remarks), '');
  IF v_clean_remarks IS NULL THEN
    RAISE EXCEPTION 'Please provide a response or summary of your resubmission';
  END IF;

  SELECT * INTO v_student_profile FROM profiles WHERE id = v_acting_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  SELECT * INTO v_document FROM documents WHERE id = p_document_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Document not found';
  END IF;

  -- Verify owning student (or system_admin)
  IF v_student_profile.role <> 'system_admin' THEN
    IF v_student_profile.role <> 'student' OR (
      v_student_profile.student_id IS DISTINCT FROM v_document.student_id
      AND LOWER(v_student_profile.email) IS DISTINCT FROM LOWER(v_document.student_email)
    ) THEN
      RAISE EXCEPTION 'Unauthorized: Only the owning student can resubmit this document';
    END IF;
  END IF;

  -- Verify document is waiting on student response
  IF v_document.current_status NOT IN ('returned', 'additional_info_requested') THEN
    RAISE EXCEPTION 'Only returned or additional-info-requested documents can be resubmitted';
  END IF;

  SELECT * INTO v_current_step FROM workflow_steps WHERE id = v_document.current_step_id;

  v_new_status := CASE
    WHEN COALESCE(v_current_step.step_order, 1) > 1 THEN 'under_review'::document_status
    ELSE 'submitted'::document_status
  END;

  UPDATE documents
  SET
    current_status = v_new_status,
    updated_at = NOW(),
    completed_at = NULL
  WHERE id = p_document_id;

  INSERT INTO document_logs (
    document_id,
    action_taken,
    previous_status,
    new_status,
    origin_department_id,
    destination_department_id,
    handled_by,
    internal_remarks,
    public_remarks
  ) VALUES (
    p_document_id,
    'submit',
    v_document.current_status,
    v_new_status,
    v_document.current_department_id,
    v_document.current_department_id,
    v_acting_user_id,
    'Student resubmitted response: ' || v_clean_remarks,
    v_clean_remarks
  );

  -- Notify active handlers for that step / department / college
  IF v_current_step.assigned_role IS NOT NULL THEN
    INSERT INTO notifications (user_id, document_id, title, message)
    SELECT p.id, p_document_id,
      'Student Resubmitted Document',
      'Student ' || v_document.student_name || ' resubmitted ' || v_document.tracking_no || ': ' || v_clean_remarks
    FROM profiles p
    WHERE p.role = v_current_step.assigned_role
      AND p.is_active = true
      AND (
        (v_current_step.assigned_role = 'department_chair' AND p.department_id = COALESCE(v_document.current_department_id, v_document.department_id))
        OR (v_current_step.assigned_role = 'college_dean' AND p.college = v_document.college)
        OR (v_current_step.assigned_role IN ('university_registrar', 'system_admin'))
      );
  ELSIF v_document.current_handler_id IS NOT NULL THEN
    INSERT INTO notifications (user_id, document_id, title, message)
    VALUES (
      v_document.current_handler_id,
      p_document_id,
      'Student Resubmitted Document',
      'Student ' || v_document.student_name || ' resubmitted ' || v_document.tracking_no || ': ' || v_clean_remarks
    );
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE EXECUTE ON FUNCTION resubmit_document(UUID, TEXT, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION resubmit_document(UUID, TEXT, UUID) TO authenticated;
