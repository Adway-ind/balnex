import axios from "axios";

const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "/api";

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
});

api.interceptors.request.use(
  (config) => {
    const isPublicAuthRoute =
      config.url === "/auth/register" || config.url === "/auth/login";

    if (isPublicAuthRoute) {
      // Public routes must not send a saved/stale token.
      if (config.headers?.Authorization) {
        delete config.headers.Authorization;
      }

      console.log("[Balnex API] Public auth request:", config.url);
      return config;
    }

    const token = localStorage.getItem("balnex_token");

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    } else if (config.headers?.Authorization) {
      delete config.headers.Authorization;
    }

    console.log("[Balnex API] Protected request:", {
      url: config.url,
      hasToken: Boolean(token),
    });

    return config;
  },
  (error) => Promise.reject(error),
);

api.interceptors.response.use(
  (response) => response,
  (error) => {
    console.error("[Balnex API] Request failed:", {
      url: error.config?.url,
      status: error.response?.status,
      message: error.response?.data?.message,
    });

    return Promise.reject(error);
  },
);

export default api;
