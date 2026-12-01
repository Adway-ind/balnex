-- Save the status of each shop's WhatsApp payment reminder template.
--
-- Back up the database, review this file, then run it once. It adds one empty
-- table and does not change existing data. WhatsApp reminders and new WhatsApp
-- connections stay blocked until this table exists.

CREATE TABLE business_whatsapp_templates (
  business_id INT UNSIGNED NOT NULL,
  waba_id VARCHAR(64) NOT NULL,
  template_name VARCHAR(512) NOT NULL,
  template_language VARCHAR(20) NOT NULL,
  template_id VARCHAR(64) NULL,

  -- A Meta status, or one set by Balnex:
  -- NOT_CREATED, NEEDS_CHECK, CONTENT_MISMATCH or WRONG_CATEGORY.
  template_status VARCHAR(32) NOT NULL DEFAULT 'NOT_CREATED',
  template_category VARCHAR(32) NULL,
  template_reason VARCHAR(255) NULL,
  template_checked_at DATETIME NULL,

  -- Goes up with every change, so a slow check cannot replace a newer update.
  revision INT UNSIGNED NOT NULL DEFAULT 0,

  PRIMARY KEY (business_id),
  KEY idx_whatsapp_templates_waba (waba_id),

  -- Removing the connection also removes its saved template status.
  CONSTRAINT fk_whatsapp_templates_connection
    FOREIGN KEY (business_id)
    REFERENCES business_whatsapp_connections (business_id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
