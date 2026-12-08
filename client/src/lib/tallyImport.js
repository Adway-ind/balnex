/**
 * Read a Tally.ERP 9 export in the browser.
 *
 * - All Masters (Display → List of Accounts → Alt+E, XML): customers are the
 *   ledgers under Sundry Debtors, or under a group inside it.
 * - Group Summary of Sundry Debtors (Alt+E, XML): what each one owes now.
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
    customers.push({
      name,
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

/** Put the balances on the customers, matching names without case. */
export function combine(masters, balances) {
  const byName = new Map(
    (balances || []).map((row) => [row.name.toLowerCase(), row]),
  );
  const used = new Set();
  const customers = masters.customers.map((customer) => {
    const key = customer.name.toLowerCase();
    const row = byName.get(key);
    if (row) used.add(key);
    return { ...customer, balance: row?.owes || 0, advance: row?.advance || 0 };
  });
  // Rows that aren't a customer are usually groups inside Sundry Debtors.
  const unmatched = (balances || []).filter(
    (row) => !used.has(row.name.toLowerCase()) && (row.owes || row.advance),
  );
  return { customers, unmatched };
}
