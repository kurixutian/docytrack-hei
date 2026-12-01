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
