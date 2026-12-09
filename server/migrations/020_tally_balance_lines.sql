-- What makes up each opening balance brought in from Tally.
--
-- When a shop also gives its Tally Day Book, each opening balance invoice
-- lists the Tally entries behind it: the latest sales bills with their items,
-- money paid to the customer, and older balances. Payments are taken to clear
-- the oldest bills first, so the latest ones are what's still owed.
--
-- These lines are for reference only. The invoice's amount, GSTR-1 and sales
-- totals don't use them. Each invoice's lines add up to its amount; the API
-- checks that before saving.
--
-- Adds one table. Nothing else changes, and running it again adds nothing.
--
-- To undo it: DROP TABLE tally_balance_lines;

CREATE TABLE IF NOT EXISTS tally_balance_lines (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  import_id int(10) unsigned NOT NULL,
  invoice_id int(10) unsigned NOT NULL,
  line_no smallint(5) unsigned NOT NULL,
  -- BILL: a sales bill. PAID_OUT: money paid to the customer. OTHER: another
  -- entry that added to what they owe. OLD_BILL: a bill from before the
  -- Day Book starts. EARLIER: the rest of the balance from before then.
  kind enum('BILL','PAID_OUT','OTHER','OLD_BILL','EARLIER') NOT NULL,
  voucher_type varchar(60) DEFAULT NULL,
  bill_number varchar(60) DEFAULT NULL,
  bill_date date DEFAULT NULL,
  -- The whole entry, and how much of it is still owed.
  bill_total decimal(14,2) DEFAULT NULL,
  amount_due decimal(14,2) NOT NULL,
  -- [{"name", "qty", "rate", "amount"}] for sales bills.
  items_json longtext DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tally_balance_lines (invoice_id, line_no),
  KEY idx_tally_balance_lines_import (import_id),
  CONSTRAINT fk_tally_balance_lines_import FOREIGN KEY (import_id)
    REFERENCES tally_imports (id) ON DELETE CASCADE,
  CONSTRAINT fk_tally_balance_lines_invoice FOREIGN KEY (invoice_id)
    REFERENCES invoices (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
