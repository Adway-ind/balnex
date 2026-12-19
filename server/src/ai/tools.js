const { tool } = require("@langchain/core/tools");
const { z } = require("zod");
const promisePool = require("../config/db");
const { moneyReceived } = require("../services/customerAdvances");

function createBalnexTools(businessId) {
  if (!businessId) {
    throw new Error("Business ID is required to create Balnex AI tools.");
  }

  const revenueSummaryTool = tool(
    async () => {
      const [rows] = await promisePool.execute(
        `
       
SELECT
  COUNT(*) AS invoice_count,
  COALESCE(SUM(i.total_amount), 0) AS billed_total,
  COALESCE(SUM(COALESCE(p.paid_amount, 0)), 0) AS collected_total,

  COALESCE(SUM(
    GREATEST(i.total_amount - COALESCE(p.paid_amount, 0), 0)
  ), 0) AS outstanding_total,

  COALESCE(SUM(
    CASE
      WHEN i.due_date < CURDATE()
      THEN GREATEST(i.total_amount - COALESCE(p.paid_amount, 0), 0)
      ELSE 0
    END
  ), 0) AS overdue_total

FROM invoices i

LEFT JOIN (
  SELECT
    invoice_id,
    SUM(amount) AS paid_amount
  FROM payments
  GROUP BY invoice_id
) p ON p.invoice_id = i.id

WHERE i.business_id = ?

        `,
        [businessId],
      );

      return JSON.stringify(rows[0]);
    },
    {
      name: "get_revenue_summary",
      description:
        "Get total invoiced amount, collected amount, outstanding balance and overdue amount for the authenticated business.",
      schema: z.object({}),
    },
  );

  const overdueInvoicesTool = tool(
    async () => {
      const [rows] = await promisePool.execute(
        `
      SELECT
        i.invoice_number,
        c.name AS customer_name,
        i.invoice_date,
        i.due_date,
        i.total_amount,
        COALESCE(p.paid_amount, 0) AS paid_amount,
        GREATEST(
          i.total_amount - COALESCE(p.paid_amount, 0),
          0
        ) AS outstanding_amount
      FROM invoices i
      LEFT JOIN customers c ON c.id = i.customer_id
      LEFT JOIN (
        SELECT invoice_id, SUM(amount) AS paid_amount
        FROM payments
        GROUP BY invoice_id
      ) p ON p.invoice_id = i.id
      WHERE
        i.business_id = ?
        AND i.due_date < CURDATE()
        AND i.total_amount > COALESCE(p.paid_amount, 0)
      ORDER BY i.due_date ASC
      LIMIT 50
      `,
        [businessId],
      );

      return JSON.stringify(rows);
    },
    {
      name: "get_overdue_invoices",
      description:
        "List overdue unpaid or partially paid invoices belonging to the authenticated business.",
      schema: z.object({}),
    },
  );

  const paymentSummaryTool = tool(
    async () => {
      const money = await moneyReceived(promisePool);
      const [rows] = await promisePool.execute(
        `
        SELECT
          COUNT(*) AS payment_count,
          COALESCE(SUM(${money.amount}), 0) AS total_collections,
          COALESCE(SUM(
            CASE
              WHEN YEAR(p.payment_date) = YEAR(CURDATE())
               AND MONTH(p.payment_date) = MONTH(CURDATE())
              THEN ${money.amount}
              ELSE 0
            END
          ), 0) AS current_month_collections
        FROM payments p
        INNER JOIN invoices i ON i.id = p.invoice_id
        ${money.join}
        WHERE i.business_id = ?
          AND ${money.where}
        `,
        [businessId],
      );

      return JSON.stringify(rows[0]);
    },
    {
      name: "get_payment_summary",
      description:
        "Get total payment count, lifetime collections and current-month collections for the authenticated business.",
      schema: z.object({}),
    },
  );

  return [revenueSummaryTool, overdueInvoicesTool, paymentSummaryTool];
}

module.exports = { createBalnexTools };
