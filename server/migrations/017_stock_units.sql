-- Stock for every kind of shop.
--
-- invoice_items.quantity gets 3 decimal places, the same as stock, so items
-- sold by weight or length (0.125 kg, 2.375 m) can be billed. Every saved
-- quantity stays the same.
--
-- products.whole_numbers: when on, the product's stock and invoice quantities
-- must be whole numbers (pieces, boxes, bottles). It starts off for every
-- product, so nothing that works today is refused.
--
-- Running it again changes nothing.
-- To undo it (only if no invoice quantity has a third decimal place):
--   ALTER TABLE invoice_items MODIFY quantity decimal(10,2) NOT NULL DEFAULT 1.00;
--   ALTER TABLE products DROP COLUMN whole_numbers;

ALTER TABLE invoice_items MODIFY quantity decimal(12,3) NOT NULL DEFAULT 1.000;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS whole_numbers tinyint(1) NOT NULL DEFAULT 0 AFTER unit;
