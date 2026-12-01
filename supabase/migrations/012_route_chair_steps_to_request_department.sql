-- Chair steps apply to the department attached to each request.
UPDATE workflow_steps
SET assigned_department_id = NULL
WHERE assigned_role = 'department_chair'
  AND assigned_department_id IS NOT NULL;

-- Keep requests already at a Chair step visible to the Chair for their department.
UPDATE documents d
SET current_department_id = d.department_id
FROM workflow_steps ws
WHERE ws.id = d.current_step_id
  AND ws.assigned_role = 'department_chair'
  AND d.current_department_id IS DISTINCT FROM d.department_id;
