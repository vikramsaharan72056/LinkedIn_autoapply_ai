import React from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Bookmark, Crosshair, Globe, RefreshCw, Rss, Search, Users } from 'lucide-react-native';
import { apiClient, errMsg } from '../../lib/api';
import { keys } from '../../lib/query';
import { live } from '../../lib/socket';
import { Button, Card, Input, Muted, Row, Secondary, toast } from '../../ui';
import { colors, font } from '../../theme';

/** Step 1 on the board: the LinkedIn app / Chrome connection, plus the scan actions from the page header. */
export const ConnectionCard: React.FC<{ maxJobs: number; onMaxJobs: (n: number) => void; onCaptured: (jobId: string) => void; busy: boolean }> = ({ maxJobs, onMaxJobs, onCaptured, busy }) => {
  const qc = useQueryClient();
  const browser = useQuery({ queryKey: keys.browser, queryFn: apiClient.getBrowserStatus, refetchInterval: 8000, retry: false });
  const hiringStatus = useQuery({ queryKey: keys.hiring, queryFn: apiClient.hiringStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 20000), retry: false });
  const notifStatus = useQuery({ queryKey: keys.notifications, queryFn: apiClient.notificationsStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 30000), retry: false });
  const connected = !!browser.data?.connected;
  const hasLinkedIn = !!browser.data?.linkedinTabUrl;
  const hiringRunning = !!hiringStatus.data?.running;
  const notifRunning = !!notifStatus.data?.running;
  const savedStatus = useQuery({ queryKey: keys.savedJobs, queryFn: apiClient.savedJobsStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 30000), retry: false });
  const savedRunning = !!savedStatus.data?.running;
  const feedStatus = useQuery({ queryKey: keys.feed, queryFn: apiClient.feedStatus, refetchInterval: (q) => (q.state.data?.running ? 3000 : 30000), retry: false });
  const feedRunning = !!feedStatus.data?.running;

  const connect = useMutation({ mutationFn: apiClient.connectBrowser, onSuccess: () => qc.invalidateQueries({ queryKey: keys.browser }), onError: (e) => toast.error(errMsg(e)) });
  const scan = useMutation({
    mutationFn: () => apiClient.scanLinkedIn({ maxJobs, skipApplied: true, onlyEasyApply: true }),
    onSuccess: (r) => {
      toast.success(`Scanned ${r.scanned} cards, saved ${r.saved} Easy Apply jobs`);
      r.warnings.forEach((w) => live.log.unshift({ stage: 'warning', status: w, timestamp: new Date().toLocaleTimeString() }));
      qc.invalidateQueries({ queryKey: keys.jobs });
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const capture = useMutation({ mutationFn: apiClient.captureActiveJob, onSuccess: (j) => { toast.success(`Captured ${j.title} @ ${j.company}`); onCaptured(j.id); qc.invalidateQueries({ queryKey: keys.jobs }); }, onError: (e) => toast.error(errMsg(e)) });
  const scanHiring = useMutation({ mutationFn: () => apiClient.scanHiringContacts({}), onSuccess: (r) => { toast.success(r.started ? 'Scanning hiring contacts in the background; jobs appear in the list as they are found.' : 'A hiring-contacts scan is already running.'); qc.invalidateQueries({ queryKey: keys.hiring }); }, onError: (e) => toast.error(errMsg(e)) });
  const scanNotifications = useMutation({ mutationFn: () => apiClient.scanNotifications({ usePage: true }), onSuccess: (r) => { toast.success(r.started ? 'Reading LinkedIn notifications...' : 'A notifications scan is already running.'); qc.invalidateQueries({ queryKey: keys.notifications }); }, onError: (e) => toast.error(errMsg(e)) });
  const scanSaved = useMutation({ mutationFn: () => apiClient.scanSavedJobs({}), onSuccess: (r) => { toast.success(r.started ? 'Reading your LinkedIn saved jobs; the Easy Apply ones are queued for assessment...' : 'A saved-jobs scan is already running.'); qc.invalidateQueries({ queryKey: keys.savedJobs }); }, onError: (e) => toast.error(errMsg(e)) });
  const scanFeed = useMutation({ mutationFn: () => apiClient.scanFeed({}), onSuccess: (r) => { toast.success(r.started ? 'Reading the home feed for hiring posts; linked jobs are imported, the rest land under Feed leads...' : 'A feed scan is already running.'); qc.invalidateQueries({ queryKey: keys.feed }); }, onError: (e) => toast.error(errMsg(e)) });

  const anyBusy = busy || scan.isPending || capture.isPending || scanHiring.isPending || hiringRunning || notifRunning || savedRunning || feedRunning;
  const hp = hiringStatus.data?.progress;
  return (
    <Card>
      <Row gap={10} align="flex-start">
        <Globe size={22} color={connected ? colors.green : colors.red} />
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.md }}>
            {connected ? (browser.data?.kind === 'linkedin-app' ? 'Connected to the LinkedIn Windows app' : `Connected to your ${browser.data?.kind === 'edge' ? 'Edge' : 'Chrome'}`) : browser.isError ? 'Backend not reachable' : 'LinkedIn app / Chrome not connected'}
          </Text>
          <Muted size={font.xs}>{browser.data?.cdpUrl}</Muted>
          <Secondary style={{ marginTop: 2 }}>
            {connected
              ? hasLinkedIn
                ? `LinkedIn view: ${browser.data?.linkedinTabTitle || browser.data?.linkedinTabUrl} ${browser.data?.loggedIn ? '(logged in)' : '(NOT logged in)'}`
                : 'No LinkedIn page open. Open Jobs in the connected app or window on the PC.'
              : browser.isError
                ? errMsg(browser.error)
                : browser.data?.error || 'On the PC: run scripts/start-linkedin-app.ps1 (LinkedIn app) or scripts/start-chrome.ps1 (Chrome), then open Jobs.'}
          </Secondary>
        </View>
      </Row>
      <Row gap={8} style={{ marginTop: 10 }}>
        <Secondary>Max jobs</Secondary>
        <Input value={String(maxJobs)} onChangeText={(t) => onMaxJobs(Math.max(1, Math.min(100, parseInt(t || '25', 10) || 25)))} keyboardType="numeric" style={{ width: 70, paddingVertical: 6, marginBottom: 0 }} />
        <View style={{ flex: 1 }} />
        <Button title={connected ? 'Refresh' : 'Connect'} size="sm" variant="secondary" onPress={() => connect.mutate()} loading={connect.isPending} icon={<RefreshCw size={13} color="#fff" />} />
      </Row>
      <Row gap={8} wrap style={{ marginTop: 10 }}>
        <Button title="Capture open job" size="sm" variant="secondary" onPress={() => capture.mutate()} disabled={!connected || anyBusy} loading={capture.isPending} icon={<Crosshair size={13} color="#fff" />} />
        <Button title="Scan job list" size="sm" variant="primary" onPress={() => scan.mutate()} disabled={!connected || anyBusy} loading={scan.isPending} icon={<Search size={13} color="#fff" />} />
        <Button
          title={hiringRunning && hp ? `Hiring: ${hp.profilesVisited}/${hp.profilesSeen - hp.profilesSkipped} new, ${hp.saved} jobs` : `Scan hiring contacts${hiringStatus.data?.history?.contacts ? ` (${hiringStatus.data.history.contacts} checked)` : ''}`}
          size="sm"
          variant="secondary"
          onPress={() => scanHiring.mutate()}
          disabled={!connected || anyBusy}
          loading={scanHiring.isPending || hiringRunning}
          icon={<Users size={13} color="#fff" />}
        />
        <Button
          title={notifRunning && notifStatus.data?.progress ? `Notifications: ${notifStatus.data.progress.saved} jobs` : `Scan notifications${notifStatus.data?.notificationsSeen ? ` (${notifStatus.data.notificationsSeen} seen)` : ''}`}
          size="sm"
          variant="secondary"
          onPress={() => scanNotifications.mutate()}
          disabled={!connected || anyBusy}
          loading={scanNotifications.isPending || notifRunning}
          icon={<Bell size={13} color="#fff" />}
        />
        <Button
          title={savedRunning && savedStatus.data?.progress ? `Saved jobs: ${savedStatus.data.progress.saved} imported` : 'Scan saved jobs'}
          size="sm"
          variant="secondary"
          onPress={() => scanSaved.mutate()}
          disabled={!connected || anyBusy}
          loading={scanSaved.isPending || savedRunning}
          icon={<Bookmark size={13} color="#fff" />}
        />
        <Button
          title={feedRunning && feedStatus.data?.progress ? `Feed: ${feedStatus.data.progress.postsSeen} posts` : `Scan feed${feedStatus.data?.leads?.new ? ` (${feedStatus.data.leads.new} leads)` : ''}`}
          size="sm"
          variant="secondary"
          onPress={() => scanFeed.mutate()}
          disabled={!connected || anyBusy}
          loading={scanFeed.isPending || feedRunning}
          icon={<Rss size={13} color="#fff" />}
        />
      </Row>
    </Card>
  );
};
