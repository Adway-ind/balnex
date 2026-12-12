-- Cash receipts from Tally, and bills that are paid or part paid.
--
-- An opening balance invoice from Tally already lists the bills behind it
-- (migration 020). Now it also lists the bills the customer has paid and
-- the receipts they paid with, so the shop can see what's paid, part paid
-- and due. A paid bill has amount_due 0. A receipt has kind RECEIPT, its
-- amount in bill_total and amount_due 0, so the dues still add up to the
-- invoice's amount. A receipt's items_json lists the bills it paid:
-- [{"kind", "type", "number", "date", "amount"}].
--
-- Adds one value to a list. Nothing else changes, and running it again
-- changes nothing.
--
-- To undo it: DELETE FROM tally_balance_lines WHERE kind = 'RECEIPT'; then
-- run the ALTER below without 'RECEIPT'.

ALTER TABLE tally_balance_lines
  MODIFY kind enum('BILL','PAID_OUT','OTHER','OLD_BILL','EARLIER','RECEIPT') NOT NULL;
