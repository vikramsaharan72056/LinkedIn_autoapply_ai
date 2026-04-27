import axios from 'axios';

export interface DashboardStats {
  total: number;
  last30Days: number;
  responseRate: number;
  byStatus: Record<string, number>;
  byPlatform: Record<string, number>;
}

export interface Application {
  id: string;
  jobId: string;
  status: string;
  coverLetter: string;
  resumePath?: string;
  screeningQA?: { question: string; answer: string; confidence: number }[];
  notes?: string;
  appliedAt: string;
  updatedAt: string;
  job: {
    id: string;
    title: string;
    company: string;
    platform: string;
    salaryRaw?: string;
    salaryParsedLpa?: number;
    isRemote: boolean;
    location?: string;
    jdText?: string;
    url: string;
  };
}

const api = axios.create({
  baseURL: 'http://localhost:3000',
  headers: { 'Content-Type': 'application/json' },
});

export const apiClient = {
  // Dashboard
  getStats: () => api.get<DashboardStats>('/applications/stats').then(r => r.data),
  getRecentApplications: (limit = 5) =>
    api.get<Application[]>(`/applications/recent?limit=${limit}`).then(r => r.data),

  // Applications
  getApplications: (params?: Record<string, string | number>) =>
    api.get<{ data: Application[]; total: number; pages: number }>('/applications', { params }).then(r => r.data),
  getApplication: (id: string) => api.get<Application>(`/applications/${id}`).then(r => r.data),
  updateApplicationStatus: (id: string, status: string, notes?: string) =>
    api.patch(`/applications/${id}/status`, { status, notes }).then(r => r.data),

  // Job processing
  processJob: (url: string) =>
    api.post('/jobs/process', { url }).then(r => r.data),
  approveApplication: (id: string) =>
    api.post(`/jobs/applications/${id}/approve`).then(r => r.data),

  // Profile
  getProfileResume: () => api.get<string>('/profile/resume').then(r => r.data),
  updateLinkedInProfile: (data: any) => api.post('/profile/linkedin', data).then(r => r.data),
  syncGitHub: () => api.post('/profile/github/sync').then(r => r.data),

  // Follow-ups
  getFollowUps: (params?: Record<string, string | number | undefined>) =>
    api.get('/follow-ups', { params }).then(r => r.data),
  getPendingFollowUps: () => api.get('/follow-ups/pending').then(r => r.data),
  updateFollowUpStatus: (id: string, status: string) =>
    api.patch(`/follow-ups/${id}/status`, { status }).then(r => r.data),
  triggerFollowUps: () => api.post('/follow-ups/trigger').then(r => r.data),

  // Analytics
  getAnalytics: () => api.get('/applications/analytics').then(r => r.data),

  // Settings
  getSettings: () => api.get('/settings').then(r => r.data),
  updateSettings: (data: any) => api.patch('/settings', data).then(r => r.data),
};

export default api;
