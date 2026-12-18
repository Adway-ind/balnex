-- A second WhatsApp reminder template that carries the invoice PDF.
--
-- Each shop can now have two templates: TEXT (the reminder as before) and PDF
-- (the same reminder with the invoice PDF attached). Balnex sends the PDF one
-- once Meta approves it, and the text one until then.
--
-- Back up the database, review this file, then run it ONCE, after
-- 005_whatsapp_templates.sql. Existing rows become TEXT templates, so nothing
-- about current reminders changes. WhatsApp reminders stay blocked until this
-- has run, because the server now looks templates up by kind.
--
-- To undo it (only once every PDF row has been deleted):
--   DELETE FROM business_whatsapp_templates WHERE template_kind = 'PDF';
--   ALTER TABLE business_whatsapp_templates
--     DROP PRIMARY KEY, ADD PRIMARY KEY (business_id),
--     DROP COLUMN template_kind;

ALTER TABLE business_whatsapp_templates
  ADD COLUMN template_kind VARCHAR(8) NOT NULL DEFAULT 'TEXT'
    AFTER business_id,
  DROP PRIMARY KEY,
  ADD PRIMARY KEY (business_id, template_kind);
