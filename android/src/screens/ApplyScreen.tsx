import React, { useEffect, useMemo, useState } from 'react';
import { RefreshControl } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../lib/api';
import { keys } from '../lib/query';
import { live } from '../lib/socket';
import { loadPrefs, savePrefs } from '../lib/storage';
import { PageTitle, Screen, toast } from '../ui';
import { colors } from '../theme';
import { CommandBar } from '../components/CommandBar';
import { AlertBanner } from '../components/apply/AlertBanner';
import { ConnectionCard } from '../components/apply/ConnectionCard';
import { JobsCard } from '../components/apply/JobsCard';
import { FeedLeadsCard } from '../components/apply/FeedLeadsCard';
import { AssessmentSheet } from '../components/apply/AssessmentSheet';
import { SessionCard } from '../components/apply/SessionCard';
import { PostCard } from '../components/apply/PostCard';
import { AutopilotCard } from '../components/apply/AutopilotCard';
import { FinishCard } from '../components/apply/FinishCard';
import { EmailAlertsCard } from '../components/apply/EmailAlertsCard';
import { ConsoleCard } from '../components/apply/ConsoleCard';

/**
 * The board's Apply page on a phone: one scrolling column of the same cards; tapping a job opens
 * the assessment panel as a sheet. Live modals (question, confirm) are mounted at the app root.
 */
export const ApplyScreen: React.FC = () => {
  const qc = useQueryClient();
  const [showApplied, setShowApplied] = useState(false);
  const [maxJobs, setMaxJobs] = useState(25);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    loadPrefs().then((p) => {
      setShowApplied(p.showApplied);
      setMaxJobs(p.maxJobs);
    });
  }, []);
  const jobs = useQuery({ queryKey: [...keys.jobs, showApplied], queryFn: () => apiClient.getLinkedInJobs(showApplied), refetchInterval: 10000 });
  const applyState = useQuery({ queryKey: keys.applyState, queryFn: apiClient.getApplyState, refetchInterval: 4000, retry: false });
  const activeInList = useMemo(() => jobs.data?.find((j) => j.id === activeJobId) || null, [jobs.data, activeJobId]);
  // The list is one page (newest 200, filtered): a job outside it (an older assessed one) is fetched on its own so the sheet can still open it.
  const activeJobById = useQuery({ queryKey: ['job-by-id', activeJobId], queryFn: () => apiClient.getJob(activeJobId!), enabled: !!activeJobId && !activeInList && !!jobs.data, retry: false });
  const activeJob = activeInList || (activeJobById.data && activeJobById.data.id === activeJobId ? activeJobById.data : null);

  // Toasts for the live events the board announces.
  useEffect(() =>
    live.onLog((d) => {
      if (d.stage === 'outreach_sent' || d.stage === 'post_published' || d.stage === 'outreach_connect') toast.success(d.status);
      else if (/failed/.test(d.stage)) toast.error(d.status);
    }),
  []);

  const onRefresh = async () => {
    setRefreshing(true);
    await qc.invalidateQueries();
    setRefreshing(false);
  };

  return (
    <>
      <Screen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brandLight} />}>
        <AlertBanner />
        <CommandBar />
        <PageTitle title="LinkedIn Easy Apply" subtitle="Pick jobs from the LinkedIn app open on your PC, assess them with Claude against your master resume, generate a tailored PDF, answer the wizard, submit." />
        <ConnectionCard maxJobs={maxJobs} onMaxJobs={(n) => { setMaxJobs(n); savePrefs({ maxJobs: n }); }} onCaptured={setActiveJobId} busy={!!applyState.data?.running} />
        <JobsCard showApplied={showApplied} onShowApplied={(v) => { setShowApplied(v); savePrefs({ showApplied: v }); }} selected={selected} onSelected={setSelected} activeJobId={activeJobId} onSelectJob={setActiveJobId} />
        <FeedLeadsCard />
        <SessionCard />
        <PostCard />
        <FinishCard />
        <AutopilotCard onSelectJob={setActiveJobId} />
        <EmailAlertsCard />
        <ConsoleCard />
      </Screen>
      <AssessmentSheet job={activeJob} onClose={() => setActiveJobId(null)} />
    </>
  );
};
