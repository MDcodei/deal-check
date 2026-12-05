import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import "../shared/ui.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary where="side panel">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
