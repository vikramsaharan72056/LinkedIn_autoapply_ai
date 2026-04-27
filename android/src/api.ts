import axios from 'axios';
import { getBackendUrl } from './config';

export interface DashboardStats {
  total: number;
  last30Days: number;
  responseRate: number;
  byStatus: Record<string, number>;
  byPlatform: Record<string, number>;
}

export interface Application {
  id: string;
  status: string;
  appliedAt: string;
  job: {
    title: string;
    company: string;
    platform: string;
    salaryParsedLpa?: number;
    salaryRaw?: string;
  };
}

export interface FollowUp {
  id: string;
  applicationId: string;
  scheduledAt: string;
  sentAt?: string;
  message: string;
  status: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  application?: {
    job: { company: string; title: string };
  };
}

async function client() {
  const baseURL = await getBackendUrl();
  return axios.create({ baseURL, timeout: 10000 });
}

export async function sendJobNotification(payload: {
  platform: string;
  title: string;
  text: string;
  url?: string;
  packageName: string;
  timestamp: number;
}): Promise<void> {
  const http = await client();
  await http.post('/notify/job', payload);
}

export async function getStats(): Promise<DashboardStats> {
  const http = await client();
  return http.get<DashboardStats>('/applications/stats').then((r) => r.data);
}

export async function getRecentApplications(limit = 10): Promise<Application[]> {
  const http = await client();
  return http.get<Application[]>(`/applications/recent?limit=${limit}`).then((r) => r.data);
}

export async function getPendingFollowUps(): Promise<FollowUp[]> {
  const http = await client();
  return http.get<FollowUp[]>('/follow-ups/pending').then((r) => r.data);
}

export async function updateFollowUpStatus(
  id: string,
  status: 'SENT' | 'SKIPPED',
): Promise<void> {
  const http = await client();
  await http.patch(`/follow-ups/${id}/status`, { status });
}

export async function testConnection(): Promise<boolean> {
  try {
    const http = await client();
    await http.get('/applications/stats');
    return true;
  } catch {
    return false;
  }
}
