-- Require each office to attach its signed PDF before sending the request onward.
CREATE OR REPLACE FUNCTION require_signed_review_pdf_before_forward()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.action_taken IN ('endorse', 'approve', 'forward') AND NOT EXISTS (
    SELECT 1
    FROM document_attachments attachment
    WHERE attachment.document_id = NEW.document_id
      AND attachment.uploaded_by = NEW.handled_by
      AND attachment.category = 'review'
      AND attachment.mime_type = 'application/pdf'
      AND attachment.file_name ILIKE '%.pdf'
  ) THEN
    RAISE EXCEPTION 'Upload your signed PDF as an Office Reviewed Copy before forwarding this document';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS require_signed_review_pdf_before_forward ON document_logs;
CREATE TRIGGER require_signed_review_pdf_before_forward
  BEFORE INSERT ON document_logs
  FOR EACH ROW
  EXECUTE FUNCTION require_signed_review_pdf_before_forward();
