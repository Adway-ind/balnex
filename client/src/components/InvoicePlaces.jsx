import { getSavedPlaces } from "../lib/invoice";

/** Show the customer's state and the delivery details saved on an invoice. */
export default function InvoicePlaces({ invoice }) {
  const { customerState, deliveryAddress, deliveryState } =
    getSavedPlaces(invoice);

  return (
    <div className="mt-1 space-y-3 text-xs leading-relaxed text-slate-600">
      {customerState && <p>State: {customerState}</p>}
      {(deliveryAddress || deliveryState) && (
        <div>
          <p className="font-semibold text-slate-800">Delivered to</p>
          {deliveryAddress && (
            <p className="whitespace-pre-line break-words">{deliveryAddress}</p>
          )}
          {deliveryState && <p>{deliveryState}</p>}
        </div>
      )}
    </div>
  );
}
