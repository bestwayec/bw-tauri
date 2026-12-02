import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import "./styles.css";

if (
  import.meta.env.VITE_E2E_ACCEPTANCE_BRIDGE === "1" &&
  typeof window !== "undefined" &&
  (window.location.hostname === "127.0.0.1" || window.location.hostname === "localhost")
) {
  void Promise.all([
    import("./lib/api"),
    import("./lib/session-store"),
    import("./lib/mocks"),
    import("./lib/media"),
    import("./lib/assignments"),
  ]).then(([api, sessionStore, mocks, media, assignments]) => {
    (window as unknown as Record<string, unknown>).__BW_ACCEPTANCE__ = {
      api,
      useSessionStore: sessionStore.useSessionStore,
      mocks,
      media,
      assignments,
    };
  });
}

const queryClient = new QueryClient();

/**
 * Last-resort screen for a render error anywhere in the app. Without it a
 * single throw (for example a WebGL library on a PC without GPU support)
 * unmounted the whole tree and left a black window.
 */
function RootCrash() {
  return (
    <div className="app-crash" role="alert">
      <p style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Ilovada kutilmagan xatolik yuz berdi</p>
      <p style={{ fontSize: 13, opacity: 0.7, margin: 0, maxWidth: 420 }}>
        Saqlangan javoblaringiz yo&apos;qolmaydi. Ilovani qayta yuklang; xatolik takrorlansa, nazoratchiga murojaat qiling.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="btn-brand"
        style={{ marginTop: 8, padding: "8px 18px", borderRadius: 10, fontWeight: 600, cursor: "pointer" }}
      >
        Qayta yuklash
      </button>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary fallback={<RootCrash />}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);
