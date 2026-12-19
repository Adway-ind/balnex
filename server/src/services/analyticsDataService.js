const pool = require("../config/db");
const { moneyReceived } = require("./customerAdvances");

const MONTHS_TO_SHOW = 6;

function roundMoney(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function dateKey(value) {
  if (!value) return "";

  // Database dates use local time. Changing them to UTC can move them back
  // a day in India.
  if (value instanceof Date) return localDateKey(value);

  return String(value).slice(0, 10);
}

function monthKey(value) {
  return dateKey(value).slice(0, 7);
}

function localDateKey(date) {
  return [
    date.getFullYear(),

    String(date.getMonth() + 1).padStart(2, "0"),

    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

async function loadAnalytics(businessId) {
  const money = await moneyReceived(pool);
  const [invoiceResult, paymentResult] = await Promise.all([
    pool.execute(
      `SELECT

         i.id,

         i.customer_id,

         COALESCE(c.name, 'Deleted customer') AS customer_name,

         i.invoice_number,

         i.invoice_type,

         i.total_amount,

         i.status,

         i.invoice_date,

         i.due_date,

         i.created_at,

         COALESCE(payment_summary.total_paid, 0) AS total_paid

       FROM invoices i

LEFT JOIN customers c

  ON c.id = i.customer_id

 AND c.business_id = i.business_id  

       LEFT JOIN (

         SELECT invoice_id, SUM(amount) AS total_paid

         FROM payments

         GROUP BY invoice_id

       ) payment_summary ON payment_summary.invoice_id = i.id

       WHERE i.business_id = ?

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

       ORDER BY i.invoice_date DESC, i.id DESC`,

      [businessId],
    ),

    pool.execute(
      `SELECT ${money.amount} AS amount, p.payment_date

       FROM payments p

       INNER JOIN invoices i ON i.id = p.invoice_id

       ${money.join}

       WHERE i.business_id = ?

         AND ${money.where}

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

       ORDER BY p.payment_date DESC, p.id DESC`,

      [businessId],
    ),
  ]);

  const invoices = invoiceResult[0];

  const payments = paymentResult[0];

  const now = new Date();

  const today = localDateKey(now);

  const currentMonth = today.slice(0, 7);

  const monthStart = new Date(now);

  monthStart.setDate(1);

  monthStart.setHours(0, 0, 0, 0);

  const monthly = [];

  for (let offset = MONTHS_TO_SHOW - 1; offset >= 0; offset -= 1) {
    const date = new Date(
      monthStart.getFullYear(),

      monthStart.getMonth() - offset,

      1,
    );

    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

    monthly.push({
      key,

      label: date.toLocaleDateString("en-IN", { month: "short" }),

      billed: 0,

      collected: 0,
    });
  }

  const monthlyByKey = new Map(monthly.map((item) => [item.key, item]));

  let billedTotal = 0;

  let collectedTotal = 0;

  let outstandingTotal = 0;

  let overdueTotal = 0;

  let overdueCount = 0;

  let paidCount = 0;

  let partialCount = 0;

  let unpaidCount = 0;

  let currentMonthBilled = 0;

  let currentMonthCollected = 0;

  let salesCount = 0;

  const customerTotals = new Map();

  for (const invoice of invoices) {
    const total = Number(invoice.total_amount) || 0;

    const paid = Number(invoice.total_paid) || 0;

    const outstanding = Math.max(0, total - paid);

    const issuedDate = invoice.invoice_date || invoice.created_at;

    const issuedMonth = monthKey(issuedDate);

    // An opening balance from Tally is money owed, not a sale.
    const isSale = invoice.invoice_type !== "OPENING_BALANCE";

    if (isSale) {
      billedTotal += total;

      salesCount += 1;
    }

    outstandingTotal += outstanding;

    if (outstanding <= 0 && total > 0) paidCount += 1;
    else if (paid > 0) partialCount += 1;
    else unpaidCount += 1;

    if (
      outstanding > 0 &&
      dateKey(invoice.due_date) &&
      dateKey(invoice.due_date) < today
    ) {
      overdueTotal += outstanding;

      overdueCount += 1;
    }

    if (!isSale) continue;

    const customerKey = String(invoice.customer_id);

    const existingCustomer = customerTotals.get(customerKey) || {
      name: invoice.customer_name,

      billed: 0,
    };

    existingCustomer.billed += total;

    customerTotals.set(customerKey, existingCustomer);

    if (issuedMonth === currentMonth) currentMonthBilled += total;

    const issuedMonthEntry = monthlyByKey.get(issuedMonth);

    if (issuedMonthEntry) issuedMonthEntry.billed += total;
  }

  for (const payment of payments) {
    const amount = Number(payment.amount) || 0;

    const paidMonth = monthKey(payment.payment_date);

    collectedTotal += amount;

    if (paidMonth === currentMonth) currentMonthCollected += amount;

    const paymentMonthEntry = monthlyByKey.get(paidMonth);

    if (paymentMonthEntry) paymentMonthEntry.collected += amount;
  }

  const topCustomer =
    [...customerTotals.values()].sort(
      (first, second) => second.billed - first.billed,
    )[0] || null;

  return {
    generatedAt: new Date().toISOString(),

    currency: "INR",

    totalInvoices: salesCount,

    billedTotal: roundMoney(billedTotal),

    collectedTotal: roundMoney(collectedTotal),

    outstandingTotal: roundMoney(outstandingTotal),

    overdueTotal: roundMoney(overdueTotal),

    overdueCount,

    paidCount,

    partialCount,

    unpaidCount,

    topCustomer: topCustomer
      ? {
          name: topCustomer.name,

          billed: roundMoney(topCustomer.billed),
        }
      : null,

    currentMonth: {
      key: currentMonth,

      billed: roundMoney(currentMonthBilled),

      collected: roundMoney(currentMonthCollected),
    },

    monthly: monthly.map((item) => ({
      ...item,

      billed: roundMoney(item.billed),

      collected: roundMoney(item.collected),
    })),
  };
}

/**

 * Loads a small, read-only detail set only when the user's question needs it.

 * Every query is scoped to the authenticated business. Gemini never receives

 * database credentials and cannot execute SQL.

 */

async function loadDetailedBusinessContext(businessId, question) {
  const money = await moneyReceived(pool);
  const text = String(question || "").toLowerCase();

  const context = {
    scope: "Authenticated business only",

    note: "Only the records returned below are available for this answer. Cancelled invoices and their payments are excluded.",
  };

  const invoiceNumberMatch = String(question || "").match(
    // Invoice numbers include a digit. Words such as "late-payment" do not.
    /\b(?=[A-Z0-9-]*\d)[A-Z0-9]{2,}(?:-[A-Z0-9]+){1,}\b/i,
  );

  const asksInvoice =
    /invoice|bill|invoice number|due date|payment status/.test(text);

  const asksCustomer =
    /customer|client|who owes|highest outstanding|top customer|balance|repeat customer|regular customer|customer behaviour|customer behavior/.test(
      text,
    );

  const asksPayment = /payment|collection|received|transaction|paid on/.test(
    text,
  );

  const asksTrend =
    /trend|compare|comparison|monthly|month.?wise|yearly|annual|last year|this year|revenue growth|growth/.test(
      text,
    );

  const asksOverdueAging =
    /overdue|ageing|aging|how long.*overdue|days overdue|late payment/.test(
      text,
    );

  const asksForecast =
    /forecast|predict|expected collection|upcoming collection|future collection|due next|next\s+month|coming\s+month|scheduled.*collection|collection.*scheduled/.test(
      text,
    );

  const asksNextMonthSchedule = /next\s+month|coming\s+month/.test(text);

  if (invoiceNumberMatch || asksInvoice) {
    const params = [businessId];

    let invoiceFilter = "";

    if (invoiceNumberMatch) {
      invoiceFilter = " AND i.invoice_number = ?";

      params.push(invoiceNumberMatch[0]);
    }

    const [rows] = await pool.execute(
      `SELECT i.invoice_number, i.invoice_date, i.due_date, i.status,

              i.total_amount, COALESCE(c.name, 'Deleted customer') AS customer_name,

              COALESCE(p.total_paid, 0) AS total_paid,

              GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0) AS outstanding

       FROM invoices i

       LEFT JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id

       LEFT JOIN (

         SELECT invoice_id, SUM(amount) AS total_paid

         FROM payments GROUP BY invoice_id

       ) p ON p.invoice_id = i.id

       WHERE i.business_id = ?

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')${invoiceFilter}

       ORDER BY i.invoice_date DESC, i.id DESC

       LIMIT 20`,

      params,
    );

    context.invoices = rows;
  }

  if (asksCustomer) {
    const [rows] = await pool.execute(
      `SELECT c.name AS customer_name,

              COUNT(i.id) AS invoice_count,

              COALESCE(SUM(i.total_amount), 0) AS total_billed,

              COALESCE(SUM(COALESCE(p.total_paid, 0)), 0) AS total_collected,

              COALESCE(SUM(GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0)), 0) AS outstanding

       FROM customers c

       LEFT JOIN invoices i ON i.customer_id = c.id

         AND i.business_id = c.business_id

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

       LEFT JOIN (

         SELECT invoice_id, SUM(amount) AS total_paid

         FROM payments GROUP BY invoice_id

       ) p ON p.invoice_id = i.id

       WHERE c.business_id = ? AND c.deleted_at IS NULL

       GROUP BY c.id, c.name

       HAVING COUNT(i.id) > 0

       ORDER BY outstanding DESC, total_billed DESC

       LIMIT 20`,

      [businessId],
    );

    context.customerBalances = rows;
  }

  if (asksPayment) {
    const [rows] = await pool.execute(
      `SELECT p.payment_date, ${money.amount} AS amount, p.payment_method,

              i.invoice_number, COALESCE(c.name, 'Deleted customer') AS customer_name

       FROM payments p

       INNER JOIN invoices i ON i.id = p.invoice_id

       ${money.join}

       LEFT JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id

       WHERE i.business_id = ?

         AND ${money.where}

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

       ORDER BY p.payment_date DESC, p.id DESC

       LIMIT 30`,

      [businessId],
    );

    context.recentPayments = rows;
  }

  // Historical revenue and collection trend: grouped by invoice/payment month.

  if (asksTrend) {
    const [invoiceRows] = await pool.execute(
      `SELECT DATE_FORMAT(i.invoice_date, '%Y-%m') AS month_key,

              COUNT(*) AS invoice_count,

              COALESCE(SUM(i.total_amount), 0) AS billed

       FROM invoices i

       WHERE i.business_id = ?

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         -- Balances brought in from Tally aren't sales.
         AND i.invoice_type <> 'OPENING_BALANCE'

         AND i.invoice_date >= DATE_SUB(CURDATE(), INTERVAL 24 MONTH)

       GROUP BY DATE_FORMAT(i.invoice_date, '%Y-%m')

       ORDER BY month_key ASC`,

      [businessId],
    );

    const [paymentRows] = await pool.execute(
      `SELECT DATE_FORMAT(p.payment_date, '%Y-%m') AS month_key,

              COUNT(*) AS payment_count,

              COALESCE(SUM(${money.amount}), 0) AS collected

       FROM payments p

       INNER JOIN invoices i ON i.id = p.invoice_id

       ${money.join}

       WHERE i.business_id = ?

         AND ${money.where}

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         AND p.payment_date >= DATE_SUB(CURDATE(), INTERVAL 24 MONTH)

       GROUP BY DATE_FORMAT(p.payment_date, '%Y-%m')

       ORDER BY month_key ASC`,

      [businessId],
    );

    // Build a complete rolling 12-calendar-month series, including zero months.

    // Keep invoice-date billing separate from payment-date collections.

    const now = new Date();

    const monthSeries = [];

    for (let offset = 11; offset >= 0; offset -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);

      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

      monthSeries.push({
        month_key: key,

        label: date.toLocaleDateString("en-IN", {
          month: "short",

          year: "numeric",
        }),

        invoice_count: 0,

        billed: 0,

        payment_count: 0,

        collected: 0,
      });
    }

    const monthMap = new Map(monthSeries.map((item) => [item.month_key, item]));

    for (const row of invoiceRows) {
      const target = monthMap.get(String(row.month_key));

      if (target) {
        target.invoice_count = Number(row.invoice_count) || 0;

        target.billed = roundMoney(Number(row.billed) || 0);
      }
    }

    for (const row of paymentRows) {
      const target = monthMap.get(String(row.month_key));

      if (target) {
        target.payment_count = Number(row.payment_count) || 0;

        target.collected = roundMoney(Number(row.collected) || 0);
      }
    }

    const currentYear = now.getFullYear();

    // Year totals use the full 24-month SQL result, not just the rolling 12 months.

    const sumRowsForYear = (rows, year, valueKey, countKey) =>
      rows

        .filter((row) => String(row.month_key).startsWith(`${year}-`))

        .reduce((total, row) => total + (Number(row[valueKey]) || 0), 0);

    const sumCountsForYear = (rows, year, countKey) =>
      rows

        .filter((row) => String(row.month_key).startsWith(`${year}-`))

        .reduce((total, row) => total + (Number(row[countKey]) || 0), 0);

    context.revenueTrend = {
      period: {
        startMonth: monthSeries[0].month_key,

        endMonth: monthSeries[11].month_key,
      },

      months: monthSeries,

      yearComparison: {
        currentYear,

        previousYear: currentYear - 1,

        currentYearBilled: roundMoney(
          sumRowsForYear(invoiceRows, currentYear, "billed"),
        ),

        previousYearBilled: roundMoney(
          sumRowsForYear(invoiceRows, currentYear - 1, "billed"),
        ),

        currentYearCollected: roundMoney(
          sumRowsForYear(paymentRows, currentYear, "collected"),
        ),

        previousYearCollected: roundMoney(
          sumRowsForYear(paymentRows, currentYear - 1, "collected"),
        ),

        currentYearInvoiceCount: sumCountsForYear(
          invoiceRows,

          currentYear,

          "invoice_count",
        ),

        previousYearInvoiceCount: sumCountsForYear(
          invoiceRows,

          currentYear - 1,

          "invoice_count",
        ),
      },

      methodology:
        "Billed revenue is grouped by invoice date; collections are grouped by payment date. The 12-month series includes months with zero activity.",
    };
  }

  // Customer repeat activity, based only on active (non-cancelled) invoices.

  if (
    /repeat customer|regular customer|customer behaviour|customer behavior|most frequent customer|loyal customer/.test(
      text,
    )
  ) {
    const [rows] = await pool.execute(
      `SELECT c.name AS customer_name,

              COUNT(i.id) AS invoice_count,

              COALESCE(SUM(i.total_amount), 0) AS total_billed,

              MAX(i.invoice_date) AS latest_invoice_date,

              MIN(i.invoice_date) AS first_invoice_date

       FROM customers c

       INNER JOIN invoices i ON i.customer_id = c.id AND i.business_id = c.business_id

       WHERE c.business_id = ? AND c.deleted_at IS NULL

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

       GROUP BY c.id, c.name

       HAVING COUNT(i.id) > 1

       ORDER BY invoice_count DESC, total_billed DESC

       LIMIT 20`,

      [businessId],
    );

    context.repeatCustomers = rows;
  }

  // Overdue ageing buckets are computed from due date and current outstanding.

  if (asksOverdueAging) {
    const [rows] = await pool.execute(
      `SELECT

         CASE

           WHEN DATEDIFF(CURDATE(), i.due_date) BETWEEN 1 AND 30 THEN '1-30 days'

           WHEN DATEDIFF(CURDATE(), i.due_date) BETWEEN 31 AND 60 THEN '31-60 days'

           WHEN DATEDIFF(CURDATE(), i.due_date) BETWEEN 61 AND 90 THEN '61-90 days'

           ELSE '90+ days'

         END AS ageing_bucket,

         COUNT(*) AS invoice_count,

         COALESCE(SUM(GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0)), 0) AS outstanding

       FROM invoices i

       LEFT JOIN (

         SELECT invoice_id, SUM(amount) AS total_paid

         FROM payments GROUP BY invoice_id

       ) p ON p.invoice_id = i.id

       WHERE i.business_id = ?

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         AND i.due_date IS NOT NULL

         AND i.due_date < CURDATE()

         AND GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0) > 0

       GROUP BY ageing_bucket

       ORDER BY MIN(DATEDIFF(CURDATE(), i.due_date)) ASC`,

      [businessId],
    );

    const buckets = rows.map((row) => ({
      ageing_bucket: row.ageing_bucket,

      invoice_count: Number(row.invoice_count) || 0,

      outstanding: roundMoney(Number(row.outstanding) || 0),
    }));

    context.overdueAgeing = {
      buckets,

      totalOverdueCount: buckets.reduce(
        (sum, bucket) => sum + bucket.invoice_count,

        0,
      ),

      totalOverdueAmount: roundMoney(
        buckets.reduce((sum, bucket) => sum + bucket.outstanding, 0),
      ),

      reconciliation:
        "The total overdue count and amount are calculated by summing the same ageing buckets returned above.",
    };
  }

  const asksPaymentBehaviour =
    /payment behavio[u]?r|late payer|late paying|who pays late|pay late|late payment pattern|on[- ]time payment|average payment delay|payment habit|payment history by customer|customer payment pattern/.test(
      text,
    );

  const asksRisk =
    /payment risk|late[- ]payment risk|risky customer|high[- ]risk customer|risk analysis|risk classification|likely to pay late|customers? who pay late/.test(
      text,
    );

  const asksCollectionEstimate =
    /collection forecast|expected collection estimate|estimate.*collect|predict.*collect|when.*customer.*pay|expected payment date/.test(
      text,
    );

  const asksPerformanceInsight =
    /revenue performance|revenue growth|revenue decline|revenue insight|business performance insight|monthly performance analysis/.test(
      text,
    );

  // Historical payment behaviour is based only on invoices fully settled by recorded payments.

  // Customers with fewer than five fully paid invoices are retained and explicitly marked

  // INSUFFICIENT_DATA; they are never assigned a risk level.

  if (asksPaymentBehaviour || asksRisk || asksCollectionEstimate) {
    const [customerRows] = await pool.execute(
      `SELECT

         c.id AS customer_id,

         c.name AS customer_name,

         COUNT(i.id) AS invoice_count,

         SUM(CASE

           WHEN i.id IS NOT NULL AND i.total_amount > 0

             AND COALESCE(p.total_paid, 0) >= i.total_amount THEN 1 ELSE 0

         END) AS fully_paid_invoice_count,

         SUM(CASE

           WHEN i.id IS NOT NULL AND i.total_amount > 0

             AND COALESCE(p.total_paid, 0) >= i.total_amount

             AND i.due_date IS NOT NULL THEN 1 ELSE 0

         END) AS fully_paid_with_due_date_count,

         SUM(CASE

           WHEN i.id IS NOT NULL AND i.total_amount > 0

             AND COALESCE(p.total_paid, 0) >= i.total_amount

             AND i.due_date IS NOT NULL

             AND DATE(p.last_payment_date) > i.due_date THEN 1 ELSE 0

         END) AS late_payment_count,

         AVG(CASE

           WHEN i.id IS NOT NULL AND i.total_amount > 0

             AND COALESCE(p.total_paid, 0) >= i.total_amount

             AND i.due_date IS NOT NULL

           THEN DATEDIFF(DATE(p.last_payment_date), i.due_date)

           ELSE NULL

         END) AS average_payment_delay_days,

         SUM(CASE

           WHEN i.id IS NOT NULL AND i.total_amount > 0

             AND COALESCE(p.total_paid, 0) >= i.total_amount

             AND i.due_date IS NULL THEN 1 ELSE 0

         END) AS settled_without_due_date_count,

         SUM(CASE

           WHEN i.id IS NOT NULL AND COALESCE(p.total_paid, 0) > 0

             AND COALESCE(p.total_paid, 0) < i.total_amount THEN 1 ELSE 0

         END) AS partially_paid_invoice_count,

         SUM(CASE

           WHEN i.id IS NOT NULL AND COALESCE(p.total_paid, 0) > 0

             AND COALESCE(p.total_paid, 0) < i.total_amount

           THEN COALESCE(p.total_paid, 0) ELSE 0

         END) AS partial_payments_received,

         SUM(CASE

           WHEN i.id IS NOT NULL AND COALESCE(p.total_paid, 0) > 0

             AND COALESCE(p.total_paid, 0) < i.total_amount

           THEN GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0) ELSE 0

         END) AS partially_paid_outstanding,

         SUM(CASE

           WHEN i.id IS NOT NULL AND COALESCE(p.total_paid, 0) <= 0 THEN 1 ELSE 0

         END) AS unpaid_invoice_count

       FROM customers c

       LEFT JOIN invoices i ON i.customer_id = c.id

         AND i.business_id = c.business_id

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

       LEFT JOIN (

         SELECT invoice_id, SUM(amount) AS total_paid, MAX(payment_date) AS last_payment_date

         FROM payments GROUP BY invoice_id

       ) p ON p.invoice_id = i.id

       WHERE c.business_id = ? AND c.deleted_at IS NULL

       GROUP BY c.id, c.name

       ORDER BY invoice_count DESC, c.name ASC`,

      [businessId],
    );

    const customerHistory = customerRows.map((row) => {
      const fullyPaidCount = Number(row.fully_paid_invoice_count) || 0;

      const riskSampleCount = Number(row.fully_paid_with_due_date_count) || 0;

      const lateCount = Number(row.late_payment_count) || 0;

      const averageDelay =
        row.average_payment_delay_days === null
          ? null
          : Number(row.average_payment_delay_days);

      const lateRate = riskSampleCount > 0 ? lateCount / riskSampleCount : null;

      let riskLevel = "INSUFFICIENT_DATA";

      if (riskSampleCount >= 5) {
        if (lateRate >= 0.6) riskLevel = "HIGH";
        else if (lateRate >= 0.3) riskLevel = "MEDIUM";
        else riskLevel = "LOW";
      }

      return {
        customerId: Number(row.customer_id),

        customerName: row.customer_name,

        invoiceCount: Number(row.invoice_count) || 0,

        fullyPaidInvoiceCount: fullyPaidCount,

        fullyPaidInvoicesWithDueDate: riskSampleCount,

        latePaymentCount: lateCount,

        latePaymentRate: lateRate === null ? null : roundMoney(lateRate * 100),

        averagePaymentDelayDays:
          averageDelay === null ? null : roundMoney(averageDelay),

        settledInvoicesWithoutDueDate:
          Number(row.settled_without_due_date_count) || 0,

        partiallyPaidInvoiceCount:
          Number(row.partially_paid_invoice_count) || 0,

        partialPaymentsReceived: roundMoney(
          Number(row.partial_payments_received) || 0,
        ),

        partiallyPaidOutstanding: roundMoney(
          Number(row.partially_paid_outstanding) || 0,
        ),

        unpaidInvoiceCount: Number(row.unpaid_invoice_count) || 0,

        riskLevel,

        riskMethod:
          riskSampleCount >= 5
            ? "Heuristic based on late-payment rate across at least five fully paid invoices with due dates; not a credit score."
            : "Insufficient history: fewer than five fully paid invoices with due dates. No risk classification assigned.",
      };
    });

    context.customerPaymentBehaviour = {
      methodology:
        "A fully paid invoice is one whose recorded payments meet or exceed its invoice total. Payment delay is measured from invoice due date to the latest recorded payment date. Invoices without due dates are excluded from delay calculations. Partial payments are reported separately and are not treated as completed payment-delay observations.",

      partialPaymentMethodology:
        "Partially paid invoices have recorded payments greater than zero but below the invoice total. Their received amount and remaining outstanding balance are reported separately. Unpaid invoices have no recorded payment amount.",

      minimumInvoicesForBehaviourSummary: 3,

      minimumFullyPaidInvoicesForRiskClassification: 5,

      riskBands: {
        HIGH: "At least 60% of qualifying fully paid invoices were paid after due date.",

        MEDIUM: "At least 30% but less than 60% were paid after due date.",

        LOW: "Less than 30% were paid after due date.",

        INSUFFICIENT_DATA:
          "Fewer than five fully paid invoices with due dates; no risk label is assigned.",
      },

      customers: customerHistory,
    };

    if (asksCollectionEstimate) {
      const [openInvoices] = await pool.execute(
        `SELECT i.id, i.invoice_number, i.customer_id,

                COALESCE(c.name, 'Deleted customer') AS customer_name,

                i.due_date, i.total_amount,

                COALESCE(p.total_paid, 0) AS total_paid,

                GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0) AS outstanding

         FROM invoices i

         LEFT JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id

         LEFT JOIN (

           SELECT invoice_id, SUM(amount) AS total_paid

           FROM payments GROUP BY invoice_id

         ) p ON p.invoice_id = i.id

         WHERE i.business_id = ?

           AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

           AND GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0) > 0

         ORDER BY i.due_date ASC, i.id ASC

         LIMIT 200`,

        [businessId],
      );

      const historyByCustomer = new Map(
        customerHistory.map((item) => [item.customerId, item]),
      );

      context.collectionEstimates = {
        methodology:
          "Indicative expected-date estimate only. For customers with at least three fully paid invoices and a known average payment delay, estimate date = invoice due date plus that customer average delay, rounded to the nearest whole day. This is not a probability, promise or guarantee of payment.",

        minimumFullyPaidInvoicesWithDueDate: 3,

        invoices: openInvoices.map((invoice) => {
          const history = historyByCustomer.get(Number(invoice.customer_id));

          const enoughHistory =
            history &&
            history.fullyPaidInvoicesWithDueDate >= 3 &&
            history.averagePaymentDelayDays !== null &&
            invoice.due_date;

          let estimatedDate = null;

          if (enoughHistory) {
            const base = new Date(`${dateKey(invoice.due_date)}T00:00:00Z`);

            base.setUTCDate(
              base.getUTCDate() +
                Math.max(0, Math.round(history.averagePaymentDelayDays)),
            );

            estimatedDate = base.toISOString().slice(0, 10);
          }

          return {
            invoiceNumber: invoice.invoice_number,

            customerName: invoice.customer_name,

            dueDate: dateKey(invoice.due_date) || null,

            outstanding: roundMoney(Number(invoice.outstanding) || 0),

            estimateStatus: estimatedDate
              ? "HISTORICAL_PATTERN_ESTIMATE"
              : "INSUFFICIENT_DATA",

            estimatedCollectionDate: estimatedDate,

            historicalFullyPaidInvoiceCount:
              history?.fullyPaidInvoiceCount || 0,

            historicalFullyPaidInvoicesWithDueDate:
              history?.fullyPaidInvoicesWithDueDate || 0,
          };
        }),

        excludedCancelledInvoices: true,

        resultLimit: 200,
      };
    }
  }

  // Revenue performance uses one explicit rolling 12-calendar-month window.

  // Date bounds are generated once in application-local time and reused by both queries.

  if (asksPerformanceInsight) {
    const now = new Date();

    const windowStart = new Date(now.getFullYear(), now.getMonth() - 11, 1);

    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    const sqlDate = (date) =>
      `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

    const startDate = sqlDate(windowStart);

    const endExclusive = sqlDate(nextMonthStart);

    const [invoiceRows] = await pool.execute(
      `SELECT DATE_FORMAT(i.invoice_date, '%Y-%m') AS month_key,

              COUNT(*) AS invoice_count, COALESCE(SUM(i.total_amount), 0) AS billed

       FROM invoices i

       WHERE i.business_id = ?

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         -- Balances brought in from Tally aren't sales.
         AND i.invoice_type <> 'OPENING_BALANCE'

         AND i.invoice_date >= ? AND i.invoice_date < ?

       GROUP BY DATE_FORMAT(i.invoice_date, '%Y-%m')

       ORDER BY month_key ASC`,

      [businessId, startDate, endExclusive],
    );

    const [paymentRows] = await pool.execute(
      `SELECT DATE_FORMAT(p.payment_date, '%Y-%m') AS month_key,

              COUNT(*) AS payment_count, COALESCE(SUM(${money.amount}), 0) AS collected

       FROM payments p

       INNER JOIN invoices i ON i.id = p.invoice_id

       ${money.join}

       WHERE i.business_id = ?

         AND ${money.where}

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         AND p.payment_date >= ? AND p.payment_date < ?

       GROUP BY DATE_FORMAT(p.payment_date, '%Y-%m')

       ORDER BY month_key ASC`,

      [businessId, startDate, endExclusive],
    );

    const months = [];

    for (let offset = 11; offset >= 0; offset -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);

      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

      months.push({
        month_key: key,

        label: date.toLocaleDateString("en-IN", {
          month: "short",

          year: "numeric",
        }),

        invoice_count: 0,

        billed: 0,

        payment_count: 0,

        collected: 0,
      });
    }

    const byMonth = new Map(months.map((item) => [item.month_key, item]));

    for (const row of invoiceRows) {
      const target = byMonth.get(String(row.month_key));

      if (target) {
        target.invoice_count = Number(row.invoice_count) || 0;

        target.billed = roundMoney(Number(row.billed) || 0);
      }
    }

    for (const row of paymentRows) {
      const target = byMonth.get(String(row.month_key));

      if (target) {
        target.payment_count = Number(row.payment_count) || 0;

        target.collected = roundMoney(Number(row.collected) || 0);
      }
    }

    const currentYear = now.getFullYear();

    // Query full calendar-year totals separately from the rolling 12-month display window.

    const nextYearStart = `${currentYear + 1}-01-01`;

    const previousYearStart = `${currentYear - 1}-01-01`;

    const [yearInvoiceRows] = await pool.execute(
      `SELECT YEAR(i.invoice_date) AS year_key, COUNT(*) AS invoice_count,

              COALESCE(SUM(i.total_amount), 0) AS billed

       FROM invoices i

       WHERE i.business_id = ?

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         -- Balances brought in from Tally aren't sales.
         AND i.invoice_type <> 'OPENING_BALANCE'

         AND i.invoice_date >= ? AND i.invoice_date < ?

       GROUP BY YEAR(i.invoice_date)`,

      [businessId, previousYearStart, nextYearStart],
    );

    const [yearPaymentRows] = await pool.execute(
      `SELECT YEAR(p.payment_date) AS year_key, COUNT(*) AS payment_count,

              COALESCE(SUM(${money.amount}), 0) AS collected

       FROM payments p

       INNER JOIN invoices i ON i.id = p.invoice_id

       ${money.join}

       WHERE i.business_id = ?

         AND ${money.where}

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         AND p.payment_date >= ? AND p.payment_date < ?

       GROUP BY YEAR(p.payment_date)`,

      [businessId, previousYearStart, nextYearStart],
    );

    const getYear = (rows, year) =>
      rows.find((row) => Number(row.year_key) === year) || {};

    const currentBilled = getYear(yearInvoiceRows, currentYear);

    const previousBilled = getYear(yearInvoiceRows, currentYear - 1);

    const currentCollected = getYear(yearPaymentRows, currentYear);

    const previousCollected = getYear(yearPaymentRows, currentYear - 1);

    context.revenuePerformance = {
      period: {
        type: "rolling_12_calendar_months",

        startMonth: months[0].month_key,

        endMonth: months[11].month_key,

        monthCount: 12,

        includesZeroActivityMonths: true,
      },

      months,

      yearComparison: {
        currentYear,

        previousYear: currentYear - 1,

        currentYearBilled: roundMoney(Number(currentBilled.billed) || 0),

        currentYearInvoiceCount: Number(currentBilled.invoice_count) || 0,

        previousYearBilled: roundMoney(Number(previousBilled.billed) || 0),

        previousYearInvoiceCount: Number(previousBilled.invoice_count) || 0,

        currentYearCollected: roundMoney(
          Number(currentCollected.collected) || 0,
        ),

        currentYearPaymentCount: Number(currentCollected.payment_count) || 0,

        previousYearCollected: roundMoney(
          Number(previousCollected.collected) || 0,
        ),

        previousYearPaymentCount: Number(previousCollected.payment_count) || 0,
      },

      methodology: `Exactly 12 calendar months from ${months[0].month_key} through ${months[11].month_key}, inclusive. Billed revenue is grouped by invoice date; collections are grouped by payment date. Zero-activity months are explicitly included. Full calendar-year comparisons are calculated separately and are not restricted to the rolling 12-month window.`,
    };
  }

  // Due-date schedule, not a probability-based prediction.

  if (asksForecast) {
    const dateFilter = asksNextMonthSchedule
      ? `AND i.due_date >= DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 1 MONTH), '%Y-%m-01')

         AND i.due_date < DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL 2 MONTH), '%Y-%m-01')`
      : `AND i.due_date >= CURDATE()`;

    const [rows] = await pool.execute(
      `SELECT DATE_FORMAT(i.due_date, '%Y-%m') AS due_month,

              COUNT(*) AS invoice_count,

              COALESCE(SUM(GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0)), 0) AS scheduled_outstanding

       FROM invoices i

       LEFT JOIN (

         SELECT invoice_id, SUM(amount) AS total_paid

         FROM payments GROUP BY invoice_id

       ) p ON p.invoice_id = i.id

       WHERE i.business_id = ?

         AND (i.status IS NULL OR UPPER(i.status) <> 'CANCELLED')

         ${dateFilter}

         AND i.due_date IS NOT NULL

         AND GREATEST(i.total_amount - COALESCE(p.total_paid, 0), 0) > 0

       GROUP BY DATE_FORMAT(i.due_date, '%Y-%m')

       ORDER BY due_month ASC

       LIMIT 12`,

      [businessId],
    );

    context.dueDateCollectionSchedule = {
      requestedPeriod: asksNextMonthSchedule
        ? "Next calendar month"
        : "Upcoming due dates",

      invoiceCount: rows.reduce(
        (sum, row) => sum + (Number(row.invoice_count) || 0),

        0,
      ),

      totalScheduledOutstanding: roundMoney(
        rows.reduce(
          (sum, row) => sum + (Number(row.scheduled_outstanding) || 0),

          0,
        ),
      ),

      methodology:
        "Outstanding invoice balances grouped by contractual due month. This is a due-date schedule, not a prediction that customers will pay.",

      rows: rows.map((row) => ({
        due_month: row.due_month,

        invoice_count: Number(row.invoice_count) || 0,

        scheduled_outstanding: roundMoney(
          Number(row.scheduled_outstanding) || 0,
        ),
      })),
    };
  }

  return context;
}

module.exports = { localDateKey, loadAnalytics, loadDetailedBusinessContext };
