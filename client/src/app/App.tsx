import { Navigate, Route, Routes } from "react-router-dom";
import { AppShell } from "./AppShell.js";
import { DashboardPage } from "../pages/DashboardPage.js";
import { NotFoundPage } from "../pages/NotFoundPage.js";

export function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
