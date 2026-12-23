import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { SiteLayout } from "./components/SiteLayout";
import DashboardLayout from "./components/DashboardLayout";
import ProtectedRoute from "./components/ProtectedRoute";
import Home from "./pages/Home";
import { Login, Register } from "./pages/Auth";
import {
  About,
  Contact,
  ForgotPassword,
  ResetPassword,
  VerifyEmail,
  PrivacyPolicy,
  AdminSecurity,
} from "./pages/Info";
import {
  DashboardHome,
  AdminUsers,
  AssignPatients,
  DoctorPatients,
  LabUpload,
  LabHistory,
  PatientResults,
  PatientProfile,
  PatientNotes,
  ChangePasswordPage,
} from "./pages/Dashboard";
import {
  NotificationCenter,
  AdminOperations,
  DoctorWorkflow,
  PatientHealthTools,
  LabCorrections,
} from "./pages/FeatureCenter";
import { PatientBooking, LabOrders } from "./pages/Booking";
import Beneficiaries from "./pages/Beneficiaries";
import WalletPage from "./pages/Wallet";
import Support from "./pages/Support";
import LabCenter from "./pages/LabCenter";
import { useAuth } from "./context/AuthContext";
function DashboardIndex() {
  const { user } = useAuth();
  return <DashboardLayout />;
}
function DashRoutes() {
  const { user } = useAuth();
  return (
    <ProtectedRoute>
      {user?.mustChangePassword ? <ChangePasswordPage /> : <DashboardLayout />}
    </ProtectedRoute>
  );
}
function RolePage({ roles, children }) {
  return <ProtectedRoute roles={roles}>{children}</ProtectedRoute>;
}
export default function App() {
  const { user } = useAuth();
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<SiteLayout />}>
          <Route index element={<Home />} />
          <Route path="/about" element={<About />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/privacy-policy" element={<PrivacyPolicy />} />
          <Route
            path="/login"
            element={user ? <Navigate to="/dashboard" /> : <Login />}
          />
          <Route
            path="/register"
            element={user ? <Navigate to="/dashboard" /> : <Register />}
          />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/verify-email" element={<VerifyEmail />} />
        </Route>
        <Route path="/dashboard" element={<DashRoutes />}>
          <Route index element={<DashboardHome />} />
          <Route
            path="users"
            element={
              <RolePage roles={["admin"]}>
                <AdminUsers />
              </RolePage>
            }
          />
          <Route
            path="assign"
            element={
              <RolePage roles={["admin"]}>
                <AssignPatients />
              </RolePage>
            }
          />
          <Route
            path="patients"
            element={
              <RolePage roles={["doctor"]}>
                <DoctorPatients />
              </RolePage>
            }
          />
          <Route
            path="upload"
            element={
              <RolePage roles={["laboratory"]}>
                <LabUpload />
              </RolePage>
            }
          />
          <Route
            path="orders"
            element={
              <RolePage roles={["laboratory"]}>
                <LabOrders />
              </RolePage>
            }
          />
          <Route
            path="plans"
            element={
              <RolePage roles={["laboratory"]}>
                <LabCenter />
              </RolePage>
            }
          />
          <Route
            path="history"
            element={
              <RolePage roles={["laboratory"]}>
                <LabHistory />
              </RolePage>
            }
          />
          <Route
            path="results"
            element={
              <RolePage roles={["patient"]}>
                <PatientResults />
              </RolePage>
            }
          />
          <Route
            path="booking"
            element={
              <RolePage roles={["patient"]}>
                <PatientBooking />
              </RolePage>
            }
          />
          <Route
            path="beneficiaries"
            element={
              <RolePage roles={["patient"]}>
                <Beneficiaries />
              </RolePage>
            }
          />
          <Route
            path="wallet"
            element={
              <RolePage roles={["patient", "laboratory", "doctor"]}>
                <WalletPage />
              </RolePage>
            }
          />
          <Route
            path="profile"
            element={
              <RolePage roles={["patient"]}>
                <PatientProfile />
              </RolePage>
            }
          />
          <Route
            path="notes"
            element={
              <RolePage roles={["patient"]}>
                <PatientNotes />
              </RolePage>
            }
          />
          <Route
            path="support"
            element={
              <RolePage roles={["patient"]}>
                <Support />
              </RolePage>
            }
          />
          <Route path="notifications" element={<NotificationCenter />} />
          <Route
            path="operations"
            element={
              <RolePage roles={["admin"]}>
                <AdminOperations />
              </RolePage>
            }
          />
          <Route
            path="security"
            element={
              <RolePage roles={["admin"]}>
                <AdminSecurity />
              </RolePage>
            }
          />
          <Route
            path="workflow"
            element={
              <RolePage roles={["doctor"]}>
                <DoctorWorkflow />
              </RolePage>
            }
          />
          <Route
            path="health-tools"
            element={
              <RolePage roles={["patient"]}>
                <PatientHealthTools />
              </RolePage>
            }
          />
          <Route
            path="corrections"
            element={
              <RolePage roles={["laboratory"]}>
                <LabCorrections />
              </RolePage>
            }
          />
        </Route>
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </BrowserRouter>
  );
}
