-- Import from Tally: a shop brings its customers and what they owe from a
-- Tally.ERP 9 export.
--
-- Adds two tables. Nothing else changes, and running it again adds nothing.
--
-- tally_imports: one row for each import, shown as the import history.
-- tally_import_records: the customers and opening balance invoices that an
-- import added, so "Undo import" removes exactly those.
--
-- What a customer owed in Tally is saved as an invoice with invoice_type
-- 'OPENING_BALANCE' and its own number series (OB-<import>-0001). These
-- invoices aren't sales: GSTR-1, sales totals and the invoice limit leave
-- them out. invoice_type is already text, so no column changes.
--
-- To undo it (only after undoing every import, or the records are lost):
--   DROP TABLE tally_import_records; DROP TABLE tally_imports;

CREATE TABLE IF NOT EXISTS tally_imports (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  business_id int(10) unsigned NOT NULL,
  company_name varchar(255) DEFAULT NULL,
  balance_date date NOT NULL,
  customers_added int(10) unsigned NOT NULL DEFAULT 0,
  balances_added int(10) unsigned NOT NULL DEFAULT 0,
  balance_total decimal(14,2) NOT NULL DEFAULT 0.00,
  status enum('IMPORTED','UNDONE') NOT NULL DEFAULT 'IMPORTED',
  created_by_user_id int(10) unsigned DEFAULT NULL,
  created_at timestamp NOT NULL DEFAULT current_timestamp(),
  undone_at datetime DEFAULT NULL,
  undone_by_user_id int(10) unsigned DEFAULT NULL,
  PRIMARY KEY (id),
  KEY idx_tally_imports_business (business_id, created_at),
  CONSTRAINT fk_tally_imports_business FOREIGN KEY (business_id)
    REFERENCES businesses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tally_import_records (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  import_id int(10) unsigned NOT NULL,
  record_type enum('CUSTOMER','INVOICE') NOT NULL,
  record_id int(10) unsigned NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tally_import_records (import_id, record_type, record_id),
  KEY idx_tally_import_records_record (record_type, record_id),
  CONSTRAINT fk_tally_import_records_import FOREIGN KEY (import_id)
    REFERENCES tally_imports (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
