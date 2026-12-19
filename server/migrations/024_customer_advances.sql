-- Money a customer paid ahead, kept for their next bill.
--
-- When a customer pays more than they owe, the extra is saved here as
-- RECEIVED. A new bill takes it off as USED, with a matching ADVANCE payment
-- on that bill. Cancelling that bill gives it back as RETURNED.
-- A customer's advance is RECEIVED + RETURNED - USED.
--
-- Adds one table. Nothing else changes, and running it again adds nothing.
-- Until it has run, payments above the balance are refused, as before.
--
-- To undo it, first make sure no customer still has an advance, then:
--   DROP TABLE customer_advances;

CREATE TABLE IF NOT EXISTS customer_advances (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  business_id int(10) unsigned NOT NULL,
  customer_id int(10) unsigned NOT NULL,
  entry_type enum('RECEIVED','USED','RETURNED') NOT NULL,
  -- Always above zero. entry_type says which way it goes.
  amount decimal(12,2) NOT NULL,
  -- The bill it came with, was used on, or came back from.
  invoice_id int(10) unsigned NOT NULL,
  -- RECEIVED: the payment it was part of. USED: the ADVANCE payment.
  payment_id int(10) unsigned DEFAULT NULL,
  created_by int(10) unsigned DEFAULT NULL,
  created_at timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (id),
  UNIQUE KEY uq_customer_advances_payment (payment_id, entry_type),
  KEY idx_customer_advances_customer (business_id, customer_id),
  KEY idx_customer_advances_invoice (invoice_id),
  CONSTRAINT fk_customer_advances_customer FOREIGN KEY (customer_id)
    REFERENCES customers (id),
  CONSTRAINT fk_customer_advances_invoice FOREIGN KEY (invoice_id)
    REFERENCES invoices (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;
