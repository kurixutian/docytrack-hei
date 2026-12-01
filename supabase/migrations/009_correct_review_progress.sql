-- Correct receive, review, and Dean approval progress for existing Supabase data.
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
