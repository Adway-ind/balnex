/**
 * Read a Tally.ERP 9 export in the browser.
 *
 * - All Masters (Display → List of Accounts → Alt+E, XML): customers are the
 *   ledgers under Sundry Debtors, or under a group inside it.
 * - Group Summary of Sundry Debtors (Alt+E, XML): what each one owes now.
 * - Day Book (Alt+E, XML, with inventory details): the bills behind each
 *   balance, and the cash receipts and other entries that paid them. It's
 *   read here, so the large file is never uploaded.
 *
 * Only names, addresses and balances are sent to the API, which checks them
 * again. Nothing here works out amounts beyond reading them.
 */

const DEBTORS = "Sundry Debtors";

/** Tally writes UTF-16 with a byte order mark. Older exports may be UTF-8. */
async function readText(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let encoding = "utf-8";
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = "utf-16le";
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = "utf-16be";
  else if (bytes[1] === 0 && bytes[0] !== 0) encoding = "utf-16le";
  const text = new TextDecoder(encoding).decode(bytes);
  // Tally writes control characters like &#4; that XML doesn't allow.
  return text.replace(/&#(?:[0-8]|1[124-9]|2\d|3[01]);/g, "");
}

function parse(text, what) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) {
    throw new Error(`The ${what} file isn't a Tally XML export.`);
  }
  return doc;
}

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

const childText = (element, tag) => {
  for (const child of element.children) {
    if (child.tagName === tag) return clean(child.textContent);
  }
  return "";
};

const firstText = (element, tags) => {
  for (const tag of tags) {
    const found = element.getElementsByTagName(tag)[0];
    const value = found && clean(found.textContent);
    if (value) return value;
  }
  return "";
};

/** Tally's 20251215 as 2025-12-15, or null. */
const toDate = (value) => {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(String(value || "").trim());
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
};

const amount = (value) => {
  const n = Number(clean(value).split(" ")[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/** Read the All Masters export: the company and its customers. */
export async function readMasters(file) {
  const doc = parse(await readText(file), "masters");
  const company = firstText(doc, ["SVCURRENTCOMPANY"]);

  const parents = new Map();
  for (const group of doc.getElementsByTagName("GROUP")) {
    parents.set(group.getAttribute("NAME"), childText(group, "PARENT"));
  }
  const isDebtor = (parent) => {
    const seen = new Set();
    let name = parent;
    while (name && !seen.has(name)) {
      if (name === DEBTORS) return true;
      seen.add(name);
      name = parents.get(name);
    }
    return false;
  };

  const ledgers = [...doc.getElementsByTagName("LEDGER")];
  if (!ledgers.length) {
    throw new Error(
      "No ledgers were found. Export All Masters from Display → List of Accounts.",
    );
  }

  const customers = [];
  for (const ledger of ledgers) {
    if (!isDebtor(childText(ledger, "PARENT"))) continue;
    const name = clean(ledger.getAttribute("NAME"));
    if (!name) continue;
    const address = [...ledger.getElementsByTagName("ADDRESS")]
      .map((line) => clean(line.textContent))
      .filter(Boolean)
      .join(", ");
    // Bills from before this year, which Tally keeps with the opening balance.
    const oldBills = [...ledger.getElementsByTagName("BILLALLOCATIONS.LIST")]
      .map((bill) => ({
        number: childText(bill, "NAME"),
        date: toDate(childText(bill, "BILLDATE")),
        // A debit is negative in Tally.
        amount: -amount(childText(bill, "OPENINGBALANCE")),
      }))
      .filter((bill) => bill.amount > 0);

    customers.push({
      name,
      oldBills,
      address,
      state: firstText(ledger, ["LEDSTATENAME", "STATENAME", "STATE"]),
      pincode: firstText(ledger, ["PINCODE"]),
      phone: firstText(ledger, ["LEDGERMOBILE", "LEDGERPHONE", "MOBILENUMBER"]),
      email: firstText(ledger, ["EMAIL"]),
    });
  }

  return {
    company,
    customers,
    suppliers: ledgers.filter((ledger) =>
      childText(ledger, "PARENT") === "Sundry Creditors",
    ).length,
    otherLedgers: ledgers.length - customers.length,
  };
}

/**
 * Read the Sundry Debtors group summary. A debit closing balance is what the
 * customer owes; Tally shows it as a negative number. A credit balance is what
 * they paid ahead.
 */
export async function readBalances(file) {
  const doc = parse(await readText(file), "balances");
  const names = [...doc.getElementsByTagName("DSPACCNAME")];
  const infos = [...doc.getElementsByTagName("DSPACCINFO")];
  if (!names.length || names.length !== infos.length) {
    throw new Error(
      "No balances were found. Export Display → Account Books → Group Summary → Sundry Debtors.",
    );
  }

  return names.map((element, index) => {
    const debit = amount(firstText(infos[index], ["DSPCLDRAMTA"]));
    const credit = amount(firstText(infos[index], ["DSPCLCRAMTA"]));
    return {
      name: firstText(element, ["DSPDISPNAME"]),
      owes: Math.round(Math.abs(debit) * 100) / 100,
      advance: Math.round(Math.abs(credit) * 100) / 100,
    };
  });
}

/**
 * Put the balances on the customers, matching names without case. With a Day
 * Book, each balance also gets the entries behind it.
 */
export function combine(masters, balances, dayBook = null) {
  const byName = new Map(
    (balances || []).map((row) => [row.name.toLowerCase(), row]),
  );
  const used = new Set();
  const customers = masters.customers.map((customer) => {
    const key = customer.name.toLowerCase();
    const row = byName.get(key);
    if (row) used.add(key);
    const withBalance = {
      ...customer,
      balance: row?.owes || 0,
      advance: row?.advance || 0,
    };
    return { ...withBalance, lines: explainBalance(withBalance, dayBook) };
  });
  // Rows that aren't a customer are usually groups inside Sundry Debtors.
  const unmatched = (balances || []).filter(
    (row) => !used.has(row.name.toLowerCase()) && (row.owes || row.advance),
  );
  return { customers, unmatched };
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** Text in the Day Book, with XML escapes turned back into characters. */
const decode = (value) =>
  clean(
    String(value || "").replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
      const n = code[1].toLowerCase() === "x"
        ? parseInt(code.slice(2), 16)
        : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 31 ? String.fromCodePoint(n) : "";
    }),
  );

/** The text of the first <tag> in a block of the Day Book, or "". */
function tagText(block, tag) {
  const start = block.indexOf(`<${tag}`);
  if (start < 0) return "";
  const open = block.indexOf(">", start);
  const close = block.indexOf(`</${tag}>`, open);
  return open < 0 || close < 0 ? "" : decode(block.slice(open + 1, close));
}

const blocks = (text, tag) => {
  const name = tag.replace(/\./g, "\\.");
  return [
    ...text.matchAll(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`, "g")),
  ].map((match) => match[1]);
};

const MAX_ITEMS = 50;

/**
 * Read the Day Book: every entry that added to what a ledger owes, with the
 * items on sales bills, and every entry that took from it, such as cash
 * receipts. Large files are read as text, not as a document, which would
 * need far more memory.
 */
export async function readDayBook(file) {
  const text = await readText(file);
  const vouchers = [...text.matchAll(/<VOUCHER [^>]*>([\s\S]*?)<\/VOUCHER>/g)];
  if (!vouchers.length) {
    throw new Error(
      "No entries were found. Export Display → Day Book, with inventory details, as XML.",
    );
  }

  const byLedger = new Map();
  // What each ledger paid or was credited: receipts, purchases set off.
  const credits = new Map();
  let from = null;
  let to = null;
  let bills = 0;

  vouchers.forEach(([, voucher], order) => {
    if (tagText(voucher, "ISCANCELLED") === "Yes") return;
    if (tagText(voucher, "ISDELETED") === "Yes") return;

    const type = tagText(voucher, "VOUCHERTYPENAME");
    const date = toDate(tagText(voucher, "DATE"));
    if (date) {
      if (!from || date < from) from = date;
      if (!to || date > to) to = date;
    }
    const isSale = /^sales/i.test(type);
    if (isSale) bills += 1;

    const items = isSale
      ? blocks(voucher, "ALLINVENTORYENTRIES.LIST")
          .map((entry) => ({
            name: tagText(entry, "STOCKITEMNAME"),
            qty: tagText(entry, "BILLEDQTY"),
            rate: tagText(entry, "RATE"),
            amount: Math.abs(amount(tagText(entry, "AMOUNT"))),
          }))
          .filter((item) => item.name)
          .slice(0, MAX_ITEMS)
      : [];

    const entries = [
      ...blocks(voucher, "LEDGERENTRIES.LIST"),
      ...blocks(voucher, "ALLLEDGERENTRIES.LIST"),
    ];
    for (const entry of entries) {
      const value = amount(tagText(entry, "AMOUNT"));
      if (value === 0) continue;
      const key = tagText(entry, "LEDGERNAME").toLowerCase();
      if (!key) continue;
      // A credit is positive: it takes from what this ledger owes.
      if (value > 0) {
        if (!credits.has(key)) credits.set(key, []);
        credits.get(key).push({
          type,
          number: tagText(voucher, "VOUCHERNUMBER"),
          date,
          amount: Math.round(value * 100) / 100,
          order,
        });
        continue;
      }
      // A debit is negative: it adds to what this ledger owes.
      if (!byLedger.has(key)) byLedger.set(key, []);
      byLedger.get(key).push({
        kind: isSale ? "BILL" : /^payment/i.test(type) ? "PAID_OUT" : "OTHER",
        type,
        number: tagText(voucher, "VOUCHERNUMBER"),
        date,
        amount: Math.round(-value * 100) / 100,
        items: isSale ? items : [],
        order,
      });
    }
  });

  return { from, to, bills, byLedger, credits };
}

// Lines sent for one customer: bills still owed, then paid bills, then
// receipts. The API allows MAX_OWED + MAX_PAID + MAX_RECEIPTS + 1.
const MAX_OWED = 150;
const MAX_PAID = 100;
const MAX_RECEIPTS = 100;
// Bills one receipt can be shown paying.
const MAX_PAID_BILLS = 50;
const toPaise = (rupees) => Math.round(Number(rupees || 0) * 100);
const newestFirst = (a, b) =>
  (b.date || "").localeCompare(a.date || "") || (b.order ?? 0) - (a.order ?? 0);

/**
 * Match receipts to the bills they paid. Tally doesn't link them, so
 * receipts, oldest first, clear the oldest debt first. `debits` are oldest
 * first, each with `total` and `due` in paise. Receipts beyond what these
 * bills were paid went to the balance from before, which is oldest, so the
 * earliest receipts go there first. If receipts are fewer, the oldest paid
 * bills were paid before the Day Book starts.
 * Adds `paid` [{ kind, type, number, date, amount }] to each receipt.
 */
function matchReceipts(debits, credits) {
  const parts = debits
    .filter((debit) => debit.total - debit.due > 0)
    .map((debit) => ({ debit, left: debit.total - debit.due }));
  const paidTotal = parts.reduce((sum, part) => sum + part.left, 0);
  const received = credits.reduce((sum, credit) => sum + credit.total, 0);

  let before = received - paidTotal;
  // Paid before the Day Book: no receipt here for them.
  let skip = -before;
  for (const part of parts) {
    if (skip <= 0) break;
    const used = Math.min(part.left, skip);
    part.left -= used;
    skip -= used;
  }

  let next = 0;
  for (const credit of credits) {
    credit.paid = [];
    let money = credit.total;
    if (before > 0) {
      const used = Math.min(money, before);
      credit.paid.push({ kind: "EARLIER", amount: used });
      before -= used;
      money -= used;
    }
    while (money > 0 && next < parts.length) {
      const part = parts[next];
      const used = Math.min(money, part.left);
      if (credit.paid.length < MAX_PAID_BILLS) {
        credit.paid.push({
          kind: part.debit.kind,
          type: part.debit.type,
          number: part.debit.number,
          date: part.debit.date,
          amount: used,
        });
      }
      part.left -= used;
      money -= used;
      if (part.left <= 0) next += 1;
    }
  }
}

/**
 * The entries behind what a customer owes, and what they've paid. Tally
 * doesn't say which bill a receipt paid, so payments are taken to clear the
 * oldest bills first: the latest bills are what's still owed, part of one may
 * be, and older ones are paid. Anything left is from before the Day Book
 * starts: older bills, then the rest.
 *
 * Every bill has `total` and `due`: due 0 is paid, less than total is part
 * paid. Receipts follow with due 0, and list the bills they paid in `items`.
 * The dues always add up to the balance.
 */
export function explainBalance(customer, dayBook) {
  let left = toPaise(customer.balance);
  if (left <= 0 || !dayBook) return [];

  const key = customer.name.toLowerCase();
  // Newest first: Day Book entries, then bills from before it.
  const debits = [
    ...[...(dayBook.byLedger.get(key) || [])].sort(newestFirst).map((entry) => ({
      kind: entry.kind,
      type: entry.type,
      number: entry.number,
      date: entry.date,
      items: entry.items,
      total: toPaise(entry.amount),
    })),
    ...[...(customer.oldBills || [])].sort(newestFirst).map((bill) => ({
      kind: "OLD_BILL",
      type: null,
      number: bill.number,
      date: bill.date,
      items: [],
      total: toPaise(bill.amount),
    })),
  ].filter((debit) => debit.total > 0);

  for (const debit of debits) {
    debit.due = Math.min(debit.total, left);
    left -= debit.due;
  }
  // What's left is from before the Day Book, with no bills to show.
  const earlier = left;

  const credits = [...(dayBook.credits?.get(key) || [])]
    .sort((a, b) => -newestFirst(a, b))
    .map((credit) => ({ ...credit, total: toPaise(credit.amount) }))
    .filter((credit) => credit.total > 0);
  matchReceipts([...debits].reverse(), credits);

  const line = (debit) => ({
    kind: debit.kind,
    type: debit.type,
    number: debit.number,
    date: debit.date,
    items: debit.items,
    total: debit.total / 100,
    due: debit.due / 100,
  });

  const owing = debits.filter((debit) => debit.due > 0);
  const owed = owing.slice(0, MAX_OWED - 1).map(line);
  // Too many to list: the rest, together, with what's from before.
  const rest =
    owing.slice(MAX_OWED - 1).reduce((sum, debit) => sum + debit.due, 0) + earlier;
  if (rest > 0) {
    owed.push(
      owing.length > MAX_OWED - 1
        ? { kind: "OTHER", type: "Older entries", items: [], total: null, due: rest / 100 }
        : { kind: "EARLIER", date: dayBook.from, items: [], total: null, due: rest / 100 },
    );
  }

  const paid = debits
    .filter((debit) => debit.due === 0)
    .slice(0, MAX_PAID)
    .map(line);

  const receipts = credits
    .reverse()
    .slice(0, MAX_RECEIPTS)
    .map((credit) => ({
      kind: "RECEIPT",
      type: credit.type,
      number: credit.number,
      date: credit.date,
      // The bills this receipt paid.
      items: credit.paid.map((bill) => ({ ...bill, amount: bill.amount / 100 })),
      total: credit.total / 100,
      due: 0,
    }));

  return [...owed, ...paid, ...receipts];
}
