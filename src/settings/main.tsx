import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ApiKey } from "./components/ApiKey";
import { Spending } from "./components/Spending";
import { Matching } from "./components/Matching";
import { StoreAccessSettings } from "./components/StoreAccessSettings";
import { Shopping } from "./components/Shopping";
import { ErrorBoundary } from "../shared/ErrorBoundary";
import "../shared/theme.css";
import "../shared/ui.css";

function Settings() {
  return (
    <div className="page">
      <h1 style={{ margin: 0, fontSize: 20 }}>DealAgent settings</h1>
      <ApiKey />
      <Spending />
      <Matching />
      <Shopping />
      <StoreAccessSettings />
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
