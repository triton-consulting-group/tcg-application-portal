import React, { lazy, Suspense } from "react";
import { Provider } from "./components/ui/provider";
import Navbar from "./components/ui/Navbar";
import GoogleRedirectReturn from "./Pages/Home/GoogleRedirectReturn";
import Footer from "./components/ui/Footer";
import { BrowserRouter as Router, Routes, Route } from "react-router-dom";
import HomePage from "./Pages/Home/Homepage";
const ApplicationPage = lazy(() => import("./Pages/ApplicationPage"));
const AssociatePage = lazy(() => import("./Pages/AssociatePage"));
import ApplicationSubmitted from "./Pages/ApplicationComponents/ApplicationSubmitted";
const ApplicationViewEdit = lazy(() => import("./Pages/ApplicationComponents/ApplicationViewEdit"));
const PortalSettingsPage = lazy(() => import("./Pages/PortalSettings/PortalSettingsPage"));
const AdminManagementPage = lazy(() => import("./Pages/AdminManagementPage"));
import AdminLoginPage from "./Pages/AdminLoginPage";
const BackupsPage = lazy(() => import("./Pages/Backups/BackupsPage"));

const RoomsPage = lazy(() => import("./Pages/Rooms/RoomsPage"));
const GroupPage = lazy(() => import("./Pages/Rooms/GroupPage"));

const App = () => {
  return (
    <Provider> 
      <Router>
      <GoogleRedirectReturn />
      <Navbar /> 
        <Suspense fallback={<p role="status">Loading portal…</p>}><Routes>
          {/* 🏠 Home Page Route */}
          <Route path="/" element={<HomePage />} />

          {/* 📄 Application Page Route */}
          <Route path="/application" element={<ApplicationPage />} />
          <Route path="/application/:id" element={<ApplicationPage />} />

          {/* 👥 Associate Page Route */}
          <Route path="/associate" element={<AssociatePage />} />
          <Route path="/associate/rounds/:roundId/rooms" element={<RoomsPage />} />
          <Route path="/associate/rounds/:roundId/groups/:groupId" element={<GroupPage />} />

          {/*Application Submitted Page Route*/}
          <Route path="/application-submitted" element={<ApplicationSubmitted />} />

          {/*Application View/Edit Page Route*/}
          <Route path="/application/view" element={<ApplicationViewEdit />} />

          {/*Admin Management Page Route*/}
          <Route path="/admin/settings" element={<PortalSettingsPage />} />
          <Route path="/admin" element={<AdminManagementPage />} />

          {/*Database Backups Page Route (super admins only)*/}
          <Route path="/admin/backups" element={<BackupsPage />} />

          {/*Admin Login Page Route*/}
          <Route path="/admin-login" element={<AdminLoginPage />} />

          {/* 404 Catch-all Route*/}
          <Route path="*" element={<h1>Page not found</h1>} />

        </Routes></Suspense>
        <Footer />
      </Router>
    </Provider>
  );
}



export default App;

