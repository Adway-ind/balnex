-- Private links that open an invoice's PDF without logging in.
--
-- WhatsApp Web can't take files from a website, so the WhatsApp message
-- carries a link for each invoice instead. The link holds a long random
-- code; only its SHA-256 hash is stored here, so the table alone can't be
-- used to open any invoice.
--
-- A link stops working when it expires (30 days), when the invoice is
-- cancelled or deleted, and shows a short note instead of the PDF once the
-- invoice is paid.
--
-- Adds one table. Nothing else changes, and running it again adds nothing.
--
-- To undo it: DROP TABLE invoice_share_links;

CREATE TABLE IF NOT EXISTS invoice_share_links (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  business_id int(10) unsigned NOT NULL,
  invoice_id int(10) unsigned NOT NULL,
  token_hash char(64) NOT NULL,
  created_by_user_id int(10) unsigned DEFAULT NULL,
  created_at datetime NOT NULL DEFAULT current_timestamp(),
  expires_at datetime NOT NULL,
  open_count int(10) unsigned NOT NULL DEFAULT 0,
  last_opened_at datetime DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_invoice_share_links_token (token_hash),
  KEY idx_invoice_share_links_invoice (invoice_id),
  CONSTRAINT fk_invoice_share_links_invoice FOREIGN KEY (invoice_id)
    REFERENCES invoices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
