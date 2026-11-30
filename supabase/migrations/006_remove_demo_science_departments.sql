-- Remove the Mathematics and Physics demo departments once they are no longer
-- referenced by application records. The seed script no longer recreates them.
DELETE FROM departments d
WHERE d.department_code IN ('MATH', 'PHYS')
  AND NOT EXISTS (
    SELECT 1 FROM profiles p WHERE p.department_id = d.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM courses c WHERE c.department_id = d.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM documents doc
    WHERE doc.department_id = d.id OR doc.current_department_id = d.id
  )
  AND NOT EXISTS (
    SELECT 1 FROM document_logs l
    WHERE l.origin_department_id = d.id OR l.destination_department_id = d.id
  );
