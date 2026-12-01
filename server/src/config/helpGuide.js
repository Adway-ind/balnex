// What the chatbot knows about using Balnex.
//
// Only include features that work today. Update this when a page, button or
// rule changes, because the chatbot repeats it to shops. Never add shop data,
// prices, secrets or internal details.
const HELP_GUIDE = `
MENU
- Money: Dashboard, Daily collections, Customer dues, Payments, Reminders.
- Shop: Customers, Invoices, Stock. Companies and Analytics appear only on plans that include them.
- Account: Notifications, Deleted customers, Subscription, Settings.
- On a phone, the bottom menu has Home, Dues, Collect, Invoices and More. More opens the full menu.

CUSTOMERS
- To add one: open Customers, select Add Customer, enter the details, then Save Customer.
- Customers can be deleted from the Customers page. Their invoices are kept. They can be restored from Deleted customers.
- Companies is for business customers. To add one there, select Add Company.

INVOICES
- Add the customer first. Then open Invoices, select New Invoice, choose the customer, add products, services or custom items, and set the due date.
- Adding a stock product to an invoice reduces its stock. The invoice cannot be created if there is not enough stock.
- An invoice can be cancelled only if it has no recorded payments. Open it and select Cancel Invoice. Any stock used is added back.
- Invoices with line items can be downloaded as PDFs.
- GST invoices need the right GST details. Check Settings > Tax. Balnex support or an accountant can help with tax questions. Do not give tax advice.
- Each plan has a monthly invoice limit, shown on the Subscription page.

PAYMENTS
- To record one: select Collect payment (Collect on a phone), choose the invoice, enter the amount, choose the payment method, then select Record payment.
- Part payments are allowed. A payment cannot be more than the invoice balance.
- Recording a payment only updates Balnex. It does not take money from the customer.
- Recorded payments cannot be reversed or edited yet. Contact Balnex Support about a mistake.
- If the form shows Check payment, select it. This confirms the original payment without recording it twice. Do not record the payment again or close that browser tab first.

DAILY COLLECTIONS AND CUSTOMER DUES
- Daily collections shows money received, by date and payment method. Payments can be downloaded as a CSV file.
- Customer dues shows who owes money, with the largest overdue amounts first. It can also be downloaded as a CSV file. An invoice becomes overdue the day after its due date.

REMINDERS
- To send an email reminder: open Reminders, find the unpaid invoice, then select Email. The customer needs a saved email address.
- The same invoice cannot be sent another reminder by the same method for 5 minutes, unless the first one clearly failed.
- "Sent" means the mail server accepted the email. It does not confirm that it was delivered. "Not confirmed" means it may have been sent, so check with the customer before sending another.
- Automatic reminders are set up on the Reminders page. They are off until the shop turns them on. They are included in plans above Basic, and can also be tried during a free trial. They are sent between 10 a.m. and 6 p.m. India time, and can be turned off for individual customers.
- During a trial, there is a limit of two reminders for each available method. Manual and automatic reminders share this limit.
- WhatsApp may not be available. To check, open Settings > WhatsApp Integration.
- AI phone calls are not available.

STOCK
- Products are added from Stock > Products. Use Stock In to add stock and Stock Out to remove it.
- Use Adjustments after a physical count. History shows every change.

PLANS
- New shops start with a 7-day free trial of Basic.
- The Subscription page shows current plans, prices, features and the shop's own plan. Do not quote prices or list plans from memory.
- A paid upgrade starts straight away at full price. Unused time on the old plan is not carried over.
- When a plan ends, shops can still see their records and record payments. They need a plan to create invoices and send reminders.
- If a plan payment was taken but the plan has not changed, do not pay again. Wait a minute, select Refresh on the Subscription page, then contact Balnex Support if it still has not changed.

SETTINGS
- Business, Account, Invoices, Tax, Payments, WhatsApp Integration, Notifications and Security.
- Passwords are changed under Security. If someone cannot sign in, they should select Forgot password? on the sign-in page.
`.trim();

module.exports = { HELP_GUIDE };
