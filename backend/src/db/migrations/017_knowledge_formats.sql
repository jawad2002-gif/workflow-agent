-- Step 12: documents can now come from PDF, Excel and Word files.
ALTER TABLE knowledge_docs DROP CONSTRAINT IF EXISTS knowledge_docs_format_check;
ALTER TABLE knowledge_docs ADD CONSTRAINT knowledge_docs_format_check CHECK (format IN ('text', 'csv', 'pdf', 'xlsx', 'docx'));