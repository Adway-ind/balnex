-- Save an address for any customer, with or without a GSTIN, and the delivery
-- address for an invoice.
--
-- Invoices already have a column for their copy of the customer's address, so
-- they reuse recipient_registered_address.
--
-- Back up the database, review this file, then run it once, before starting the
-- new API. It only adds two empty columns. It does not guess addresses or change
-- any saved customers or invoices. The old API still works after it runs.

ALTER TABLE customers
  ADD COLUMN billing_address VARCHAR(500) NULL DEFAULT NULL
    AFTER gst_registered_address;

ALTER TABLE invoices
  ADD COLUMN delivery_address VARCHAR(500) NULL DEFAULT NULL
    AFTER recipient_country_code;
