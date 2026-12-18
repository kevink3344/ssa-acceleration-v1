import { Route, Routes } from "react-router-dom";
import { AppRoot, AppShell, HomeRedirect, RequireAuth, RequireSsa } from "./AppRoot.js";
import { DashboardPage } from "../pages/DashboardPage.js";
import { NotFoundPage } from "../pages/NotFoundPage.js";
import { SignInPage } from "../pages/SignInPage.js";
import { RegisterPage } from "../pages/RegisterPage.js";
import { ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from "../pages/PasswordPages.js";
import { ChangePasswordPage } from "../pages/ChangePasswordPage.js";
import { SettingsPage } from "../pages/SettingsPage.js";
import { SubmissionsPage } from "../pages/SubmissionsPage.js";
import { AddSubmissionPage } from "../pages/AddSubmissionPage.js";
import { WebhookLogPage } from "../pages/WebhookLogPage.js";
import { ReportsPage } from "../pages/ReportsPage.js";
import { AuditTrailPage } from "../pages/AuditTrailPage.js";
import { SchoolMatchingPage } from "../pages/SchoolMatchingPage.js";
import { PinnedPage } from "../pages/PinnedPage.js";
import { NotificationsPage } from "../pages/NotificationsPage.js";
import { RecycleBinPage } from "../pages/RecycleBinPage.js";

export function App() {
  return (
    <Routes>
      <Route element={<AppRoot />}>
        {/* Public */}
        <Route path="sign-in" element={<SignInPage />} />
        <Route path="register" element={<RegisterPage />} />
        <Route path="forgot-password" element={<ForgotPasswordPage />} />
        <Route path="reset-password" element={<ResetPasswordPage />} />
        <Route path="verify-email" element={<VerifyEmailPage />} />

        {/* Signed-in shell */}
        <Route element={<RequireAuth />}>
          <Route element={<AppShell />}>
            <Route index element={<HomeRedirect />} />
            <Route path="dashboard" element={<DashboardPage />} />
            <Route path="submissions" element={<SubmissionsPage />} />
            <Route path="pinned" element={<PinnedPage />} />
            <Route path="submissions/new" element={<AddSubmissionPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="notifications" element={<NotificationsPage />} />
            <Route path="change-password" element={<ChangePasswordPage />} />
            <Route element={<RequireSsa />}>
              <Route path="settings" element={<SettingsPage />} />
              <Route path="webhook-log" element={<WebhookLogPage />} />
              <Route path="school-matching" element={<SchoolMatchingPage />} />
              <Route path="audit" element={<AuditTrailPage />} />
              <Route path="recycle-bin" element={<RecycleBinPage />} />
            </Route>
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}