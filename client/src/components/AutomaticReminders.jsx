import { useEffect, useMemo, useState } from "react";
import { CalendarClock } from "lucide-react";
import api from "../services/api";

const inputClass =
  "w-16 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs! text-slate-800 disabled:bg-slate-50 disabled:text-slate-400";

function Check({ label, checked, onChange, disabled }) {
  return (
    <label className="flex items-center gap-2 text-xs text-slate-700">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-indigo-600"
      />
      {label}
    </label>
  );
}

function DaysOption({ label, value, fallback, max, onChange }) {
  const enabled = value !== null;

  return (
    <div className="flex items-center gap-2">
      <Check
        label={label}
        checked={enabled}
        onChange={(checked) => onChange(checked ? fallback : null)}
      />
      <input
        type="number"
        aria-label={`Number of days: ${label}`}
        min="1"
        max={max}
        disabled={!enabled}
        value={enabled ? value : ""}
        onChange={(event) =>
          onChange(event.target.value === "" ? "" : Number(event.target.value))
        }
        className={inputClass}
      />
    </div>
  );
}

export default function AutomaticReminders({ customers }) {
  const [form, setForm] = useState(null);
  const [savedEnabled, setSavedEnabled] = useState(false);
  const [optedOut, setOptedOut] = useState(() => new Set());
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingCustomer, setSavingCustomer] = useState(null);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    let active = true;

    api
      .get("/reminders/automatic")
      .then((response) => {
        if (!active) return;
        const { settings, opted_out_customer_ids: ids } = response.data.data;
        setForm(settings);
        setSavedEnabled(settings.is_enabled);
        setOptedOut(new Set(ids));
      })
      .catch((error) => {
        if (!active) return;
        setMessage({
          error: true,
          text:
            error.response?.data?.message ||
            "Unable to load automatic reminder settings.",
        });
      });

    return () => {
      active = false;
    };
  }, []);

  const visibleCustomers = useMemo(() => {
    const term = search.trim().toLowerCase();

    return customers
      .filter((customer) =>
        term
          ? String(customer.name || "").toLowerCase().includes(term)
          : optedOut.has(Number(customer.id)),
      )
      .slice(0, 20);
  }, [customers, search, optedOut]);

  const update = (name) => (value) =>
    setForm((current) => ({ ...current, [name]: value }));

  const save = async (event) => {
    event.preventDefault();

    if (
      form.is_enabled &&
      !savedEnabled &&
      !window.confirm(
        "Turn on automatic reminders? Balnex will send real messages to your customers on the days you chose.",
      )
    ) {
      return;
    }

    setSaving(true);
    setMessage(null);

    try {
      await api.put("/reminders/automatic", form);
      setSavedEnabled(form.is_enabled);
      setMessage({
        text: form.is_enabled
          ? "Saved. Automatic reminders are on."
          : "Saved. Automatic reminders are off.",
      });
    } catch (error) {
      setMessage({
        error: true,
        text: error.response?.data?.message || "Unable to save settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  const toggleCustomer = async (customerId, allowed) => {
    setSavingCustomer(customerId);
    setMessage(null);

    try {
      await api.put(`/reminders/automatic/customers/${customerId}`, {
        opted_out: !allowed,
      });
      setOptedOut((current) => {
        const next = new Set(current);
        if (allowed) next.delete(customerId);
        else next.add(customerId);
        return next;
      });
    } catch (error) {
      setMessage({
        error: true,
        text:
          error.response?.data?.message || "Unable to update this customer.",
      });
    } finally {
      setSavingCustomer(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <CalendarClock size={16} />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Automatic Reminders
            </h2>
            <p className="text-xs text-slate-500">
              Sent between 10 a.m. and 6 p.m. India time, for unpaid invoices
              only. Included with plans above Basic. During a trial, they use
              your trial reminders.
            </p>
          </div>
        </div>
        {form && (
          <span
            className={`shrink-0 rounded-md px-2 py-1 text-xs font-bold ${
              savedEnabled
                ? "bg-emerald-50 text-emerald-700"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            {savedEnabled ? "On" : "Off"}
          </span>
        )}
      </div>

      {message && (
        <p
          role={message.error ? "alert" : "status"}
          className={`mt-4 rounded-lg px-3 py-2 text-xs ${
            message.error
              ? "bg-rose-50 text-rose-700"
              : "bg-emerald-50 text-emerald-700"
          }`}
        >
          {message.text}
        </p>
      )}

      {form && (
        <>
          <form onSubmit={save} className="mt-5 space-y-4">
            <Check
              label="Send reminders automatically"
              checked={form.is_enabled}
              onChange={update("is_enabled")}
            />

            <div className="grid gap-5 sm:grid-cols-2">
              <fieldset className="space-y-2">
                <legend className="mb-2 text-xs font-bold text-slate-900">
                  Send by
                </legend>
                <Check
                  label="Email"
                  checked={form.email_enabled}
                  onChange={update("email_enabled")}
                />
                <Check
                  label="WhatsApp (needs customer consent)"
                  checked={form.whatsapp_enabled}
                  onChange={update("whatsapp_enabled")}
                />
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="mb-2 text-xs font-bold text-slate-900">
                  Send on
                </legend>
                <DaysOption
                  label="Days before the due date"
                  value={form.days_before}
                  fallback={3}
                  max={30}
                  onChange={update("days_before")}
                />
                <Check
                  label="The due date"
                  checked={form.on_due_date}
                  onChange={update("on_due_date")}
                />
                <DaysOption
                  label="Days after the due date"
                  value={form.days_after}
                  fallback={7}
                  max={60}
                  onChange={update("days_after")}
                />
              </fieldset>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs! font-semibold! text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save settings"}
            </button>
          </form>

          <div className="mt-5 border-t border-slate-100 pt-4">
            <h3 className="text-xs font-bold text-slate-900">
              Turn off for a customer
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Search for a customer, then untick their name. Changes save
              straight away. You can still send them reminders yourself.
            </p>
            <input
              type="search"
              aria-label="Search customers"
              placeholder="Search customers"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="mt-3 w-full max-w-sm rounded-lg border border-slate-200 px-3 py-2 text-xs!"
            />
            <ul className="mt-3 space-y-2">
              {visibleCustomers.map((customer) => {
                const id = Number(customer.id);

                return (
                  <li key={id}>
                    <Check
                      label={customer.name}
                      checked={!optedOut.has(id)}
                      disabled={savingCustomer !== null}
                      onChange={(allowed) => toggleCustomer(id, allowed)}
                    />
                  </li>
                );
              })}
            </ul>
            {visibleCustomers.length === 0 && (
              <p className="text-xs text-slate-500">
                {search.trim()
                  ? "No customers found."
                  : "No customers are turned off."}
              </p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
