-- User-defined document type metadata. Existing files and pending proposals
-- remain valid without inventing a classification for historical documents.
ALTER TABLE employee_attachments ADD COLUMN document_type text;
ALTER TABLE employee_attachments ADD CONSTRAINT employee_attachments_document_type_valid
  CHECK (document_type IS NULL OR (
    document_type=btrim(document_type) AND
    length(document_type) BETWEEN 1 AND 100 AND
    document_type !~ '[[:cntrl:]]'
  ));
