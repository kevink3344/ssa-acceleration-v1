import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { App } from "./app/App.js";
import { applyTheme, readTheme } from "./app/theme.js";
import { applyLoginPanel, cachedLoginPanel, syncLoginPanel } from "./app/loginPanel.js";
import "./styles/wcpss.css";
import "./styles/app.css";

applyTheme(readTheme());
applyLoginPanel(cachedLoginPanel());
void syncLoginPanel();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false
    }
  }
});

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing #root element");

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>
);
