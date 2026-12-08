import api from "../services/api";

/** The signed-in user, as saved at sign-in or after switching business. */
export function getSavedUser() {
  try {
    return JSON.parse(localStorage.getItem("balnex_user") || "null");
  } catch {
    return null;
  }
}

/**
 * A name for this login and business, for things kept in the browser such as
 * unsent invoices. The first business keeps the login's name, so what was
 * kept before more businesses were added is still found.
 */
export function accountKey() {
  const user = getSavedUser();
  const userId = user?.id ?? "user";
  const businessId = Number(user?.businessId);
  const homeId = Number(user?.homeBusinessId ?? user?.businessId);

  return businessId && homeId && businessId !== homeId
    ? `${userId}:b${businessId}`
    : String(userId);
}

/**
 * Open another business on this login. Reloads the dashboard, so nothing
 * from the last business stays on screen.
 */
export async function switchBusiness(id) {
  const { data } = await api.post(`/businesses/${id}/switch`);
  if (!data?.token || !data?.user) {
    throw new Error("The server didn't open that business. Please try again.");
  }

  // The user includes homeBusinessId, the login's first business.
  localStorage.setItem("balnex_token", data.token);
  localStorage.setItem("balnex_user", JSON.stringify(data.user));
  window.location.assign("/dashboard");
}
