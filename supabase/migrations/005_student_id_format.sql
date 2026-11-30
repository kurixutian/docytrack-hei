-- Student IDs look like 24-0001 (year + number). NOT VALID keeps existing rows; new writes are checked.
ALTER TABLE profiles ADD CONSTRAINT profiles_student_id_format
  CHECK (student_id IS NULL OR student_id ~ '^\d{2}-\d{4}$') NOT VALID;
