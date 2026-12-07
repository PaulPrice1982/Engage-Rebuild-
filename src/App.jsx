import ConnectionsMarketplace from '@/components/ConnectionsMarketplace';
import AskDetent from '@/pages/AskDetent';
import AdminAskDetent from '@/pages/AdminAskDetent';
import AdminGuardrails from '@/pages/AdminGuardrails';
import AdminProviderRates from '@/pages/AdminProviderRates';
import AdminProviderCosts from '@/pages/AdminProviderCosts';
import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { BrowserRouter as Router, Navigate, Route, Routes } from 'react-router-dom';
import PageNotFound from './lib/PageNotFound';
import { AuthProvider, useAuth } from '@/lib/AuthContext';
import UserNotRegisteredError from '@/components/UserNotRegisteredError';
import ScrollToTop from './components/ScrollToTop';
// Add page imports here
import AdminPasswordLogin from '@/pages/AdminPasswordLogin';
import AdminAccess from '@/pages/AdminAccess';
import SmtpSettings from '@/pages/SmtpSettings';
import Home from '@/pages/Home';
import PilotLogin from '@/pages/PilotLogin';
import Login from '@/pages/Login';
import Register from '@/pages/Register';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import Widget from '@/pages/Widget';
import Portal from '@/pages/Portal';
import AdminIntegrations from '@/pages/AdminIntegrations';
import AdminPlans from '@/pages/AdminPlans';
import AdminHome from '@/pages/AdminHome';
import AdminCustomers from '@/pages/AdminCustomers';
import AdminWorkspace from '@/pages/AdminWorkspace';
import AdminSectorLearning from '@/pages/AdminSectorLearning';
import AdminAuditLog from '@/pages/AdminAuditLog';
import ProtectedRoute from '@/components/ProtectedRoute';
import RequireAdmin from '@/components/RequireAdmin';
import ConsoleLayout from '@/components/ConsoleLayout';
// v0.7 staff2 START: support queue, operations, communications log, health and alert settings
import AdminSupport from '@/pages/AdminSupport';
import AdminOperations from '@/pages/AdminOperations';
import AdminCommunications from '@/pages/AdminCommunications';
import AdminCareSettings from '@/pages/AdminCareSettings';
// v0.7 staff2 END

const AuthenticatedApp = () => {
  const { isLoadingAuth, isLoadingPublicSettings, authError, navigateToLogin } = useAuth();

  // Show loading spinner while checking app public settings or auth
  if (isLoadingPublicSettings || isLoadingAuth) {
    return (
      <div className="fixed inset-0 flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
      </div>
    );
  }

  // Handle authentication errors
  if (authError && !['/', '/widget', '/admin-login', '/login', '/pilot-login', '/register', '/forgot-password', '/reset-password'].includes(window.location.pathname)) {
    if (authError.type === 'user_not_registered') {
      return <UserNotRegisteredError />;
    } else if (authError.type === 'auth_required') {
      // Redirect to login automatically
      navigateToLogin();
      return null;
    }
  }

  // Render the main app
  return (
    <Routes>
      {/* Add your page Route elements here */}
      <Route path="/" element={<Home />} />
      <Route path="/pilot-login" element={<PilotLogin />} />
      <Route path="/admin-login" element={<AdminPasswordLogin />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/widget" element={<Widget />} />
      <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
        <Route element={<ConsoleLayout />}>
          <Route path="/portal" element={<Portal />} />
          <Route path="/ask-detent" element={<AskDetent />} />
          <Route element={<RequireAdmin />}>
            <Route path="/admin/connections" element={<ConnectionsMarketplace platform/>} />
            <Route path="/admin/access" element={<AdminAccess />} />
            <Route path="/admin/email" element={<SmtpSettings />} />
            <Route path="/admin" element={<AdminHome />} />
            <Route path="/admin/ask-detent" element={<AdminAskDetent />} />
            {/* Always routed: the menu shows Guardrails when the server allows it (platform-guardrails-v1) even in a Live build, and the API refuses it where it is off. */}
            <Route path="/admin/guardrails" element={<AdminGuardrails />} />
            <Route path="/admin/provider-rates" element={<AdminProviderRates />} />
            <Route path="/admin/provider-costs" element={<AdminProviderCosts />} />
            <Route path="/admin/plans" element={<AdminPlans />} />
            <Route path="/admin/integrations" element={<AdminIntegrations key="openai" />} />
            <Route path="/admin/integrations/anthropic" element={<AdminIntegrations key="anthropic" provider="anthropic" />} />
            <Route path="/admin/integrations/elevenlabs" element={<AdminIntegrations key="elevenlabs" provider="elevenlabs" />} />
            <Route path="/admin/customers" element={<AdminCustomers />} />
            <Route path="/admin/customers/:workspaceId" element={<AdminWorkspace />} />
            <Route path="/admin/sector-learning" element={<AdminSectorLearning />} />
            <Route path="/admin/audit" element={<AdminAuditLog />} />
            {/* v0.7 staff2 START */}
            <Route path="/admin/support" element={<AdminSupport />} />
            <Route path="/admin/operations" element={<AdminOperations />} />
            <Route path="/admin/communications" element={<AdminCommunications />} />
            <Route path="/admin/care-settings" element={<AdminCareSettings />} />
            {/* v0.7 staff2 END */}
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<PageNotFound />} />
    </Routes>
  );
};


function App() {

  return (
    <AuthProvider>
      {import.meta.env.VITE_DEPLOYMENT_ENV === 'Dev' && <div className="fixed bottom-3 right-3 z-50 rounded-full border border-amber-400 bg-amber-100 px-4 py-2 text-xs font-semibold text-amber-950">Dev environment</div>}
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <ScrollToTop />
          <AuthenticatedApp />
        </Router>
        <Toaster />
      </QueryClientProvider>
    </AuthProvider>
  )
}

export default App
