-- Quotations: shops send a price quote first, and turn it into a bill later.
--
-- Adds one table. Nothing else changes, and running it again adds nothing.
-- The quote's items are kept in items_json: the items as sent to the API,
-- with the amounts the API worked out for each one. form_json keeps the
-- website form, so "Make invoice" can fill in the New invoice form.
-- Expired isn't stored: a quote is expired when valid_until has passed.
-- To undo it: DROP TABLE quotations;

CREATE TABLE IF NOT EXISTS quotations (
  id int(10) unsigned NOT NULL AUTO_INCREMENT,
  business_id int(10) unsigned NOT NULL,
  customer_id int(10) unsigned NOT NULL,
  seq int(10) unsigned NOT NULL,
  quote_number varchar(30) NOT NULL,
  quote_date date NOT NULL,
  valid_until date DEFAULT NULL,
  status enum('OPEN','ACCEPTED','INVOICED','CANCELLED') NOT NULL DEFAULT 'OPEN',
  invoice_type varchar(30) NOT NULL,
  bill_of_supply_reason varchar(40) DEFAULT NULL,
  delivery_state_code char(2) DEFAULT NULL,
  delivery_address text DEFAULT NULL,
  tax_type varchar(20) NOT NULL DEFAULT 'NONE',
  subtotal_amount decimal(12,2) NOT NULL DEFAULT 0.00,
  discount_amount decimal(12,2) NOT NULL DEFAULT 0.00,
  tax_total decimal(12,2) NOT NULL DEFAULT 0.00,
  cgst_total decimal(12,2) NOT NULL DEFAULT 0.00,
  sgst_total decimal(12,2) NOT NULL DEFAULT 0.00,
  igst_total decimal(12,2) NOT NULL DEFAULT 0.00,
  total_amount decimal(12,2) NOT NULL DEFAULT 0.00,
  items_json mediumtext NOT NULL,
  form_json mediumtext DEFAULT NULL,
  notes text DEFAULT NULL,
  invoice_id int(10) unsigned DEFAULT NULL,
  created_by_user_id int(10) unsigned DEFAULT NULL,
  created_at timestamp NOT NULL DEFAULT current_timestamp(),
  updated_at timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (id),
  UNIQUE KEY uq_quotations_number (business_id, seq),
  UNIQUE KEY uq_quotations_invoice (invoice_id),
  KEY idx_quotations_list (business_id, status, quote_date),
  KEY idx_quotations_customer (customer_id),
  CONSTRAINT fk_quotations_business FOREIGN KEY (business_id)
    REFERENCES businesses (id) ON DELETE CASCADE,
  CONSTRAINT fk_quotations_customer FOREIGN KEY (customer_id)
    REFERENCES customers (id) ON DELETE CASCADE,
  CONSTRAINT fk_quotations_invoice FOREIGN KEY (invoice_id)
    REFERENCES invoices (id) ON DELETE SET NULL,
  CONSTRAINT fk_quotations_user FOREIGN KEY (created_by_user_id)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
