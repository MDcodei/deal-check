import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./Root";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import "../shared/theme.css";
import "./panel.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary where="side panel">
      <Root />
    </ErrorBoundary>
  </StrictMode>,
);
