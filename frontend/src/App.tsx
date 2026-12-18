import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { Sidebar } from './components/Sidebar';
import { TopNav } from './components/TopNav';
import { Dashboard } from './pages/Dashboard';
import { ApplicationsPage } from './pages/Applications';
import { ApplicationDetail } from './pages/ApplicationDetail';
import { ApplyPage } from './pages/Apply';
import { ProfilePage } from './pages/Profile';
import { AnalyticsPage } from './pages/Analytics';
import { FollowUpsPage } from './pages/FollowUps';
import { SettingsPage } from './pages/Settings';
import { OutreachPage } from './pages/Outreach';
import { EmployerSiteJobsPage } from './pages/EmployerSiteJobs';
import { WhatsAppPage } from './pages/WhatsApp';
import { JobSearchPage } from './pages/JobSearch';
import { ContractsPage, ContractTemplatesPage } from './pages/Contracts';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <div className="app-layout">
          <Sidebar />
          <main className="main-content">
            <TopNav />
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/applications" element={<ApplicationsPage />} />
              <Route path="/applications/:id" element={<ApplicationDetail />} />
              <Route path="/apply" element={<ApplyPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/analytics" element={<AnalyticsPage />} />
              <Route path="/follow-ups" element={<FollowUpsPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/outreach" element={<OutreachPage />} />
              <Route path="/employer-site-jobs" element={<EmployerSiteJobsPage />} />
              <Route path="/whatsapp" element={<WhatsAppPage />} />
              {/* Hirist: its own board and applications under /hirist; Profile and Settings are shared. */}
              <Route path="/hirist" element={<Navigate to="/hirist/apply" replace />} />
              <Route path="/hirist/apply" element={<ApplyPage />} />
              <Route path="/hirist/applications" element={<ApplicationsPage />} />
              <Route path="/hirist/applications/:id" element={<ApplicationDetail />} />
              {/* Job Search: the ai-job-search framework as its own board (one page; Profile and Settings shared). */}
              <Route path="/jobsearch" element={<JobSearchPage />} />
              {/* Contracts: freelance / contract leads (Google Jobs kit). */}
              <Route path="/contracts" element={<ContractsPage />} />
              <Route path="/contracts/templates" element={<ContractTemplatesPage />} />
            </Routes>
          </main>
        </div>


        <Toaster
          position="bottom-right"
          toastOptions={{
            style: {
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
              fontSize: '13px',
            },
          }}
        />
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
