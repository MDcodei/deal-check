import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiKey } from "./components/ApiKey";
import { Spending } from "./components/Spending";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import "../shared/ui.css";

function Settings() {
  return (
    <div className="page">
      <h1 style={{ margin: 0, fontSize: 20 }}>DealAgent settings</h1>
      <ApiKey />
      <Spending />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary where="settings page">
      <Settings />
    </ErrorBoundary>
  </StrictMode>,
);
