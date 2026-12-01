-- Route returns to the previous office and close actions after terminal decisions.
-- Separate receipt and review progress; route Dean approvals to the Registrar.
UPDATE workflow_steps SET allowed_actions = '["receive", "return", "request_additional_info"]'::jsonb WHERE assigned_role = 'department_chair' AND step_name = 'Received by Department';
UPDATE workflow_steps SET allowed_actions = '["start_review", "endorse", "forward", "return", "request_additional_info"]'::jsonb WHERE assigned_role = 'department_chair' AND step_name = 'Under Review';
UPDATE workflow_steps SET allowed_actions = '["receive", "return", "request_additional_info"]'::jsonb WHERE assigned_role = 'college_dean' AND step_name = 'Received by College Dean';
UPDATE workflow_steps SET allowed_actions = '["start_review", "approve", "reject", "forward", "return", "request_additional_info"]'::jsonb WHERE assigned_role = 'college_dean' AND step_name = 'Dean Action Taken';

-- Route requests stranded on the old Dean approval checkpoint to the Registrar.
WITH stranded_approvals AS (
  SELECT d.id, (SELECT next_step.id FROM workflow_steps next_step WHERE next_step.workflow_id = d.workflow_template_id AND next_step.step_order > dean_step.step_order AND next_step.assigned_role = 'university_registrar' ORDER BY next_step.step_order LIMIT 1) AS registrar_step_id
  FROM documents d JOIN workflow_steps dean_step ON dean_step.id = d.current_step_id
  WHERE d.current_status = 'approved' AND dean_step.assigned_role = 'college_dean'
)
UPDATE documents d SET current_step_id = stranded.registrar_step_id FROM stranded_approvals stranded WHERE d.id = stranded.id AND stranded.registrar_step_id IS NOT NULL;

-- Repair returned requests created before return routing was added.
WITH existing_returns AS (
  SELECT
    d.id,
    d.department_id,
    ws.assigned_role AS previous_role,
    CASE WHEN ws.assigned_role = 'department_chair' THEN ws.id ELSE (
      SELECT previous_step.id
      FROM workflow_steps previous_step
      WHERE previous_step.workflow_id = ws.workflow_id
        AND previous_step.step_order < ws.step_order
        AND previous_step.assigned_role = CASE ws.assigned_role
          WHEN 'university_registrar' THEN 'college_dean'::user_role
          ELSE 'department_chair'::user_role
        END
        AND previous_step.allowed_actions ? 'receive'
      ORDER BY previous_step.step_order DESC
      LIMIT 1
    ) END AS target_step_id
  FROM documents d
  JOIN workflow_steps ws ON ws.id = d.current_step_id
  WHERE d.current_status = 'returned'
)
UPDATE documents d
SET
  current_step_id = COALESCE(r.target_step_id, d.current_step_id),
  current_department_id = CASE
    WHEN r.previous_role = 'department_chair' THEN NULL
    ELSE r.department_id
  END
FROM existing_returns r
WHERE d.id = r.id;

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
  v_next_step := v_current_step;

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

  IF p_action IN ('request_additional_info', 'start_review', 'reject', 'archive') THEN
    -- Keep the assigned step while waiting for a student or preserving terminal history.
    v_target_step_id := v_document.current_step_id;
    v_target_department_id := v_document.current_department_id;
  ELSIF p_action = 'return' AND v_current_step.assigned_role = 'department_chair' THEN
    -- A Chair returns the request to the student; NULL marks that it is waiting on them.
    v_target_step_id := v_document.current_step_id;
    v_target_department_id := NULL;
  ELSIF p_action = 'return' THEN
    -- Return to the previous office's receiving step so it can resume the workflow.
    SELECT * INTO v_next_step
    FROM workflow_steps
    WHERE workflow_id = v_document.workflow_template_id
      AND step_order < COALESCE(v_current_step.step_order, 0)
        AND assigned_role = CASE v_current_step.assigned_role
        WHEN 'university_registrar' THEN 'college_dean'::user_role
        ELSE 'department_chair'::user_role
      END
      AND allowed_actions ? 'receive'
    ORDER BY step_order DESC
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'No previous office step is configured to receive this document';
    END IF;

    v_target_step_id := v_next_step.id;
    v_target_department_id := v_document.department_id;
  ELSE
    -- Endorse directly to the Dean and Dean approvals/forwards directly to the Registrar.
    SELECT * INTO v_next_step
    FROM workflow_steps
    WHERE workflow_id = v_document.workflow_template_id
      AND step_order > COALESCE(v_current_step.step_order, 0)
      AND (p_action <> 'endorse' OR assigned_role = 'college_dean')
      AND (p_action <> 'approve' OR v_user_role <> 'college_dean' OR assigned_role = 'university_registrar')
      AND (p_action <> 'forward' OR v_user_role <> 'college_dean' OR assigned_role = 'university_registrar')
    ORDER BY step_order
    LIMIT 1;

    IF NOT FOUND AND (p_action = 'endorse' OR (p_action IN ('approve', 'forward') AND v_user_role = 'college_dean')) THEN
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
    v_target_department_id,
    v_acting_user_id,
    COALESCE(NULLIF(BTRIM(p_internal_remarks), ''), v_effective_remarks),
    v_public_remarks_final
  );

  -- Create notifications for next step assignees (only when advancing)
  IF p_action NOT IN ('request_additional_info', 'start_review', 'reject', 'archive')
    AND NOT (p_action = 'return' AND v_user_role = 'department_chair')
    AND v_next_step.assigned_role IS NOT NULL THEN
    INSERT INTO notifications (user_id, document_id, title, message)
    SELECT p.id, p_document_id,
      'New Document Assigned',
      'A document (' || v_document.tracking_no || ') has been assigned to you for ' || v_next_step.step_name
    FROM profiles p
    WHERE p.role = v_next_step.assigned_role
      AND (v_next_step.assigned_department_id IS NULL OR p.department_id = v_next_step.assigned_department_id)
      AND (v_next_step.assigned_role <> 'department_chair' OR p.department_id = v_target_department_id)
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

  IF v_document.current_status = 'returned' AND v_document.current_department_id IS NOT NULL THEN
    RAISE EXCEPTION 'This document was returned to the department and cannot be resubmitted by the student';
  END IF;

  SELECT * INTO v_current_step FROM workflow_steps WHERE id = v_document.current_step_id;

  v_new_status := CASE
    WHEN COALESCE(v_current_step.step_order, 1) > 1 THEN 'under_review'::document_status
    ELSE 'submitted'::document_status
  END;

  UPDATE documents
  SET
    current_status = v_new_status,
    current_department_id = v_document.department_id,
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
    v_document.department_id,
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

-- The Chair remains able to view a request they returned to its student.
CREATE OR REPLACE FUNCTION can_access_document(user_id UUID, document_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  user_role user_role;
  user_department_id UUID;
  user_college VARCHAR(255);
  doc_record RECORD;
BEGIN
  SELECT role, department_id, college INTO user_role, user_department_id, user_college
  FROM profiles WHERE id = user_id;

  IF user_role = 'system_admin' OR user_role = 'university_registrar' THEN
    RETURN TRUE;
  END IF;

  SELECT * INTO doc_record FROM documents WHERE id = document_id;

  IF user_role = 'student' THEN
    RETURN doc_record.student_id = (SELECT student_id FROM profiles WHERE id = user_id);
  ELSIF user_role = 'department_chair' THEN
    RETURN doc_record.current_department_id = user_department_id
      OR (doc_record.current_status = 'returned'
        AND doc_record.current_department_id IS NULL
        AND doc_record.current_handler_id = user_id);
  ELSIF user_role = 'college_dean' THEN
    RETURN doc_record.college = user_college;
  END IF;

  RETURN FALSE;
END;
$$;

DROP POLICY IF EXISTS "Department chairs can view documents in their department" ON documents;
CREATE POLICY "Department chairs can view documents in their department" ON documents
  FOR SELECT TO authenticated USING (
    (current_department_id = (SELECT department_id FROM profiles WHERE id = auth.uid())
      OR (current_status = 'returned' AND current_department_id IS NULL AND current_handler_id = auth.uid()))
    AND (SELECT role FROM profiles WHERE id = auth.uid()) = 'department_chair'
  );

DROP POLICY IF EXISTS "Department chairs can update documents in their department" ON documents;
CREATE POLICY "Department chairs can update documents in their department" ON documents
  FOR UPDATE TO authenticated USING (
    (current_department_id = (SELECT department_id FROM profiles WHERE id = auth.uid())
      OR (current_status = 'returned' AND current_department_id IS NULL AND current_handler_id = auth.uid()))
    AND (SELECT role FROM profiles WHERE id = auth.uid()) = 'department_chair'
  );
