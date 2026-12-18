import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Eye, EyeOff, Filter, Link2, Plug, Plus, Save, X, Zap } from 'lucide-react-native';
import { apiClient, errMsg } from '../lib/api';
import { keys } from '../lib/query';
import type { MoreStackParams } from '../navigation/AppNavigator';
import { Button, Card, Input, Muted, PageTitle, Row, Screen, Secondary, Select, Spinner, TextArea, Toggle, toast } from '../ui';
import { colors, font, radius } from '../theme';

interface Settings {
  filters: { minSalaryLpa: number; requireRemote: boolean; targetTechStack: string[]; targetRoles: string[] };
  sessions: { linkedinCookie: string; githubToken: string; githubUsername: string };
  notifications: { dailyDigestHour: number; enablePushNotifications: boolean };
  autoApply: { enabled: boolean; requireApprovalForScreeningQA: boolean };
  chrome: { cdpUrl: string; cdpUrls: string[] };
  assessment: { mode: 'claude-desktop' | 'claude-api'; apiModel: string; masterResumePath: string; minScoreToApply: number };
  apply: { autoSubmit: boolean; requireResumeVerification: boolean; uncheckFollowCompany: boolean; maxWizardSteps: number; confirmationTimeoutSec: number };
  autopilot: { enabled: boolean; assess: boolean; apply: boolean; minPreScoreToAssess: number; minScoreToApply: number; requireVerdictApply: boolean; allowLowConfidenceAnswers: boolean; dailyApplyCap: number; cycleMinutes: number; maxAssessPerCycle: number; maxApplyPerCycle: number; restartLinkedInAppWhenWedged: boolean; scanHiringContactsEveryHours: number; scanNotifications: boolean; scanNotificationsPageEveryHours: number };
  posts: { enabled: boolean; voicePath: string; topics: string[]; hashtags: string[]; productBlurb: string; rotation: string[] };
  schedule: { enabled: boolean; everyHours: number; windowMinutes: number; quietHoursStart: number; quietHoursEnd: number; searchUrls: string[]; maxJobsPerSearch: number };
  alerts: { target: 'pc' | 'phone' | 'both'; speak: boolean; toast: boolean; voice: string; repeat: number; intervalSec: number };
  emailAlerts: { enabled: boolean; pollMinutes: number; senders: string[]; folder: string; autoScan: boolean; captureLinkedJobs: boolean; maxJobsPerAlert: number; autoQueueMinPreScore: number; markSeen: boolean; lookbackDays: number; recentWindowMinutes: number };
}

const DEFAULTS: Settings = {
  filters: { minSalaryLpa: 0, requireRemote: false, targetTechStack: [], targetRoles: [] },
  sessions: { linkedinCookie: '', githubToken: '', githubUsername: '' },
  notifications: { dailyDigestHour: 9, enablePushNotifications: false },
  autoApply: { enabled: false, requireApprovalForScreeningQA: true },
  chrome: { cdpUrl: 'http://127.0.0.1:9333', cdpUrls: ['http://127.0.0.1:9222'] },
  assessment: { mode: 'claude-desktop', apiModel: 'claude-sonnet-5-5', masterResumePath: '../resumes/Master_Resume.txt', minScoreToApply: 60 },
  apply: { autoSubmit: false, requireResumeVerification: true, uncheckFollowCompany: true, maxWizardSteps: 20, confirmationTimeoutSec: 900 },
  autopilot: { enabled: false, assess: true, apply: true, minPreScoreToAssess: 60, minScoreToApply: 75, requireVerdictApply: true, allowLowConfidenceAnswers: false, dailyApplyCap: 10, cycleMinutes: 10, maxAssessPerCycle: 5, maxApplyPerCycle: 3, restartLinkedInAppWhenWedged: true, scanHiringContactsEveryHours: 6, scanNotifications: true, scanNotificationsPageEveryHours: 2 },
  posts: { enabled: true, voicePath: '../resumes/voice.md', topics: [], hashtags: [], productBlurb: '', rotation: ['Opinion', 'Teach', 'Proof', 'Opinion', 'Teach', 'Story', 'Offer'] },
  schedule: { enabled: false, everyHours: 3, windowMinutes: 30, quietHoursStart: 23, quietHoursEnd: 7, searchUrls: [], maxJobsPerSearch: 25 },
  alerts: { target: 'pc', speak: true, toast: true, voice: '', repeat: 3, intervalSec: 40 },
  emailAlerts: { enabled: false, pollMinutes: 5, senders: ['jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'jobs-listings@linkedin.com'], folder: 'INBOX', autoScan: true, captureLinkedJobs: true, maxJobsPerAlert: 25, autoQueueMinPreScore: 0, markSeen: true, lookbackDays: 2, recentWindowMinutes: 30 },
};

const SectionHeader: React.FC<{ icon: React.ReactNode; title: string; description: string }> = ({ icon, title, description }) => (
  <Row gap={10} align="flex-start" style={{ marginBottom: 12 }}>
    <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: colors.brandGlow, alignItems: 'center', justifyContent: 'center' }}>{icon}</View>
    <View style={{ flex: 1 }}>
      <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>{title}</Text>
      <Secondary size={font.xs}>{description}</Secondary>
    </View>
  </Row>
);

/** Number field that keeps a text draft so the user can clear and retype. */
const NumberField: React.FC<{ label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; hint?: string }> = ({ label, value, onChange, min, max, hint }) => {
  const [draft, setDraft] = useState(String(value));
  const [seen, setSeen] = useState(value);
  // The parent's value changed (settings loaded or another field clamped it): refresh the draft during render.
  if (value !== seen) {
    setSeen(value);
    setDraft(String(value));
  }
  return (
    <Input
      label={label}
      hint={hint}
      value={draft}
      keyboardType="numeric"
      onChangeText={setDraft}
      onBlur={() => {
        let n = parseFloat(draft);
        if (Number.isNaN(n)) n = value;
        if (min !== undefined) n = Math.max(min, n);
        if (max !== undefined) n = Math.min(max, n);
        onChange(n);
        setDraft(String(n));
      }}
    />
  );
};

const SecretField: React.FC<{ label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string }> = ({ label, value, onChange, placeholder, hint }) => {
  const [show, setShow] = useState(false);
  return (
    <View>
      <Row gap={6} align="flex-end">
        <View style={{ flex: 1 }}><Input label={label} value={value} onChangeText={onChange} placeholder={placeholder} secureTextEntry={!show} autoCapitalize="none" autoCorrect={false} hint={hint} /></View>
        <Pressable onPress={() => setShow((v) => !v)} style={{ paddingBottom: hint ? 22 : 10 }} hitSlop={8}>{show ? <EyeOff size={16} color={colors.textMuted} /> : <Eye size={16} color={colors.textMuted} />}</Pressable>
      </Row>
    </View>
  );
};

const TagInput: React.FC<{ label: string; tags: string[]; placeholder: string; onChange: (tags: string[]) => void; hint?: string }> = ({ label, tags, placeholder, onChange, hint }) => {
  const [input, setInput] = useState('');
  const add = () => {
    const t = input.trim().replace(/,$/, '');
    if (t) onChange([...tags, t]);
    setInput('');
  };
  return (
    <View style={{ marginBottom: 8 }}>
      <Text style={{ color: colors.textSecondary, fontSize: font.xs, fontWeight: '600', marginBottom: 4 }}>{label}</Text>
      <Row gap={6} wrap style={{ marginBottom: 6 }}>
        {tags.map((t, i) => (
          <Row key={`${t}-${i}`} gap={4} style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: 20, backgroundColor: colors.brandGlow, borderWidth: 1, borderColor: colors.borderActive }}>
            <Text style={{ color: colors.brandLight, fontSize: font.xs }}>{t}</Text>
            <Pressable onPress={() => onChange(tags.filter((_, idx) => idx !== i))} hitSlop={6}><X size={11} color={colors.textMuted} /></Pressable>
          </Row>
        ))}
      </Row>
      <Row gap={6}>
        <View style={{ flex: 1 }}><Input value={input} onChangeText={(v) => (v.endsWith(',') ? (setInput(v), add()) : setInput(v))} placeholder={tags.length ? 'Add more…' : placeholder} onSubmitEditing={add} returnKeyType="done" style={{ marginBottom: 0 }} autoCapitalize="none" /></View>
        <Button title="Add" size="sm" variant="ghost" onPress={add} disabled={!input.trim()} icon={<Plus size={12} color={colors.textSecondary} />} />
      </Row>
      {hint ? <Muted size={font.xs}>{hint}</Muted> : null}
    </View>
  );
};

const Boxed: React.FC<{ title: string; hint: string; value: boolean; onChange: (v: boolean) => void; dim?: boolean }> = ({ title, hint, value, onChange, dim }) => (
  <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 6, marginBottom: 8, opacity: dim ? 0.5 : 1 }}>
    <Toggle label={title} hint={hint} value={value} onChange={onChange} />
  </View>
);

/** The board's Settings page, all nine sections and every field. */
export const SettingsScreen: React.FC = () => {
  const nav = useNavigation<NativeStackNavigationProp<MoreStackParams>>();
  const qc = useQueryClient();
  const q = useQuery<Settings>({ queryKey: keys.settings, queryFn: apiClient.getSettings, staleTime: 60_000 });
  const [form, setForm] = useState<Settings>(DEFAULTS);
  const [loadedFrom, setLoadedFrom] = useState<unknown>(null);
  // Load the server's settings into the form once per fetched object (render-time sync, no effect).
  if (q.data && q.data !== loadedFrom) {
    const d: any = q.data;
    setLoadedFrom(q.data);
    setForm({
      filters: { ...DEFAULTS.filters, ...d.filters },
      sessions: { ...DEFAULTS.sessions, ...d.sessions },
      notifications: { ...DEFAULTS.notifications, ...d.notifications },
      autoApply: { ...DEFAULTS.autoApply, ...d.autoApply },
      chrome: { ...DEFAULTS.chrome, ...d.chrome },
      assessment: { ...DEFAULTS.assessment, ...d.assessment },
      apply: { ...DEFAULTS.apply, ...d.apply },
      emailAlerts: { ...DEFAULTS.emailAlerts, ...d.emailAlerts },
      autopilot: { ...DEFAULTS.autopilot, ...d.autopilot },
      schedule: { ...DEFAULTS.schedule, ...d.schedule },
      posts: { ...DEFAULTS.posts, ...d.posts },
      alerts: { ...DEFAULTS.alerts, ...d.alerts },
    });
  }
  const save = useMutation({ mutationFn: () => apiClient.updateSettings(form), onSuccess: () => { qc.invalidateQueries({ queryKey: keys.settings }); toast.success('Settings saved'); }, onError: (e) => toast.error(errMsg(e)) });
  const patch = <K extends keyof Settings>(key: K) => (p: Partial<Settings[K]>) => setForm((f) => ({ ...f, [key]: { ...f[key], ...p } }));
  const setFilters = patch('filters');
  const setSessions = patch('sessions');
  const setNotifications = patch('notifications');
  const setAutoApply = patch('autoApply');
  const setChrome = patch('chrome');
  const setAssessment = patch('assessment');
  const setApply = patch('apply');
  const setAuto = patch('autopilot');
  const setPosts = patch('posts');
  const setSchedule = patch('schedule');
  const setAlerts = patch('alerts');
  const setEmail = patch('emailAlerts');

  if (q.isLoading) return <Screen><PageTitle title="Settings" /><Card><Spinner /></Card></Screen>;
  if (q.isError) return <Screen><PageTitle title="Settings" /><Card><Text style={{ color: colors.red }}>{errMsg(q.error)}</Text></Card></Screen>;
  const saveButton = <Button title={save.isPending ? 'Saving…' : 'Save Settings'} variant="primary" onPress={() => save.mutate()} loading={save.isPending} icon={<Save size={14} color="#fff" />} />;

  return (
    <Screen>
      <PageTitle title="Settings" subtitle="Filters, sessions, automation and notifications" right={saveButton} />

      <Pressable onPress={() => nav.navigate('Connection')} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, marginBottom: 12, backgroundColor: pressed ? colors.bgCardHover : colors.bgCard, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border })}>
        <Plug size={18} color={colors.brandLight} />
        <View style={{ flex: 1 }}><Text style={{ color: colors.textPrimary, fontWeight: '600' }}>Connection (this phone)</Text><Muted size={font.xs}>Backend address and API token</Muted></View>
      </Pressable>

      <Card>
        <SectionHeader icon={<Filter size={18} color={colors.brandLight} />} title="Job Filters" description="Define criteria for jobs AutoApply should target" />
        <NumberField label={`Minimum Salary (LPA): ₹${form.filters.minSalaryLpa} LPA`} value={form.filters.minSalaryLpa} min={0} max={100} onChange={(n) => setFilters({ minSalaryLpa: n })} />
        <Boxed title="Require remote jobs only" hint="Remote preference" value={form.filters.requireRemote} onChange={(v) => setFilters({ requireRemote: v })} />
        <TagInput label="Target Tech Stack" tags={form.filters.targetTechStack} placeholder="e.g. React, Node.js, TypeScript" onChange={(t) => setFilters({ targetTechStack: t })} hint="Only jobs matching these will be targeted." />
        <TagInput label="Target Roles" tags={form.filters.targetRoles} placeholder="e.g. Frontend Engineer, Full Stack Developer" onChange={(t) => setFilters({ targetRoles: t })} hint="Job titles that match your search. Leave empty to apply broadly." />
      </Card>

      <Card>
        <SectionHeader icon={<Link2 size={18} color={colors.brandLight} />} title="Platform Sessions" description="Authentication credentials used to apply on your behalf" />
        <SecretField label="LinkedIn Cookie" value={form.sessions.linkedinCookie} onChange={(v) => setSessions({ linkedinCookie: v })} placeholder="Paste your LinkedIn li_at cookie value" hint="Browser developer tools → Application → Cookies → linkedin.com → li_at" />
        <Input label="GitHub Username" value={form.sessions.githubUsername} onChangeText={(v) => setSessions({ githubUsername: v })} placeholder="your-github-username" autoCapitalize="none" />
        <SecretField label="GitHub Personal Access Token" value={form.sessions.githubToken} onChange={(v) => setSessions({ githubToken: v })} placeholder="ghp_xxxxxxxxxxxx" />
      </Card>

      <Card>
        <SectionHeader icon={<Zap size={18} color={colors.brandLight} />} title="LinkedIn Easy Apply engine" description="Chrome connection, Claude assessment mode and submission behaviour" />
        <Input label="Preferred DevTools URL" hint="9333 = LinkedIn app, 9222 = Chrome; the other is tried as fallback" value={form.chrome.cdpUrl} onChangeText={(v) => setChrome({ cdpUrl: v })} autoCapitalize="none" />
        <Select label="Assessment mode" value={form.assessment.mode} options={[{ value: 'claude-desktop', label: 'Claude Desktop (MCP server, queue jobs)' }, { value: 'claude-api', label: 'Claude API (ANTHROPIC_API_KEY in backend/.env)' }]} onChange={(v) => setAssessment({ mode: v as Settings['assessment']['mode'] })} />
        <Input label="Claude API model" value={form.assessment.apiModel} onChangeText={(v) => setAssessment({ apiModel: v })} autoCapitalize="none" />
        <Input label="Master resume path (.txt or .pdf)" value={form.assessment.masterResumePath} onChangeText={(v) => setAssessment({ masterResumePath: v })} autoCapitalize="none" />
        <NumberField label="Max wizard steps" value={form.apply.maxWizardSteps} min={1} onChange={(n) => setApply({ maxWizardSteps: n })} />
        <NumberField label="Confirmation timeout (seconds)" value={form.apply.confirmationTimeoutSec} min={30} onChange={(n) => setApply({ confirmationTimeoutSec: n })} />
        <Boxed title="Auto-submit at the Review step" hint="Off = the wizard pauses with a screenshot and waits for your confirmation (recommended)." value={form.apply.autoSubmit} onChange={(v) => setApply({ autoSubmit: v })} />
        <Boxed title="Resume verification before any submission (compulsory)" hint='Nothing is submitted, by you or by Autopilot, until you open the tailored PDF and press "Resume verified" on the job. A regenerated PDF needs a fresh check.' value={form.apply.requireResumeVerification !== false} onChange={(v) => setApply({ requireResumeVerification: v })} />
        <Boxed title='Untick "Follow company" before submitting' hint="LinkedIn pre-ticks it on the review screen." value={form.apply.uncheckFollowCompany} onChange={(v) => setApply({ uncheckFollowCompany: v })} />
      </Card>

      <Card>
        <SectionHeader icon={<Zap size={18} color={colors.brandLight} />} title="Autopilot (unattended mode)" description="Every cycle: assess new strong jobs, apply to assessed jobs that pass the guard rails, and keep the LinkedIn app healthy. Anything uncertain is held for your confirmation." />
        <Boxed title="Enable Autopilot" hint="Runs every N minutes while the backend is up." value={form.autopilot.enabled} onChange={(v) => setAuto({ enabled: v })} />
        <NumberField label="Assess jobs with pre-score ≥" value={form.autopilot.minPreScoreToAssess} min={0} max={100} onChange={(n) => setAuto({ minPreScoreToAssess: n })} />
        <NumberField label="Auto-submit when Claude score ≥" value={form.autopilot.minScoreToApply} min={0} max={100} onChange={(n) => setAuto({ minScoreToApply: n })} />
        <NumberField label="Daily application cap" value={form.autopilot.dailyApplyCap} min={0} onChange={(n) => setAuto({ dailyApplyCap: n })} />
        <NumberField label="Cycle every (minutes)" value={form.autopilot.cycleMinutes} min={2} onChange={(n) => setAuto({ cycleMinutes: n })} />
        <NumberField label="Max assessments per cycle" value={form.autopilot.maxAssessPerCycle} min={0} onChange={(n) => setAuto({ maxAssessPerCycle: n })} />
        <NumberField label="Max applications per cycle" value={form.autopilot.maxApplyPerCycle} min={0} onChange={(n) => setAuto({ maxApplyPerCycle: n })} />
        <NumberField label="Scan hiring contacts every (hours, 0 = off)" value={form.autopilot.scanHiringContactsEveryHours} min={0} onChange={(n) => setAuto({ scanHiringContactsEveryHours: n })} />
        <NumberField label="Scan LinkedIn notifications every (hours, 0 = off)" value={form.autopilot.scanNotificationsPageEveryHours} min={0} onChange={(n) => setAuto({ scanNotificationsPageEveryHours: n })} />
        <Toggle label="Assess automatically" value={form.autopilot.assess} onChange={(v) => setAuto({ assess: v })} />
        <Toggle label="Apply automatically" value={form.autopilot.apply} onChange={(v) => setAuto({ apply: v })} />
        <Toggle label='Only verdict "apply"' value={form.autopilot.requireVerdictApply} onChange={(v) => setAuto({ requireVerdictApply: v })} />
        <Toggle label="Submit even with low-confidence answers" value={form.autopilot.allowLowConfidenceAnswers} onChange={(v) => setAuto({ allowLowConfidenceAnswers: v })} />
        <Toggle label="Restart LinkedIn app when stuck" value={form.autopilot.restartLinkedInAppWhenWedged} onChange={(v) => setAuto({ restartLinkedInAppWhenWedged: v })} />
      </Card>

      <Card>
        <SectionHeader icon={<Bell size={18} color={colors.brandLight} />} title="Daily LinkedIn post" description="Claude Desktop writes one post a day from voice.md and the master resume. The backend scores it; you approve it on the Apply tab and it is published through the LinkedIn app. Nothing goes out without your tap." />
        <Toggle label="Ask for a post in the morning session" value={form.posts.enabled} onChange={(v) => setPosts({ enabled: v })} />
        <TextArea label="Topics to be known for (one per line)" rows={5} value={(form.posts.topics || []).join('\n')} onChangeText={(t) => setPosts({ topics: t.split('\n').map((x) => x.trim()).filter(Boolean) })} />
        <Input label="Hashtags (comma separated)" value={(form.posts.hashtags || []).join(', ')} onChangeText={(t) => setPosts({ hashtags: t.split(',').map((x) => x.trim()).filter(Boolean) })} autoCapitalize="none" />
        <Input label="Post type by weekday (Sun..Sat, comma separated)" value={(form.posts.rotation || []).join(', ')} onChangeText={(t) => setPosts({ rotation: t.split(',').map((x) => x.trim()).filter(Boolean) })} />
        <TextArea label="Product blurb (Veltora)" rows={3} value={form.posts.productBlurb} onChangeText={(t) => setPosts({ productBlurb: t })} />
        <Input label="Voice file (relative to backend/)" value={form.posts.voicePath} onChangeText={(t) => setPosts({ voicePath: t })} autoCapitalize="none" />
      </Card>

      <Card>
        <SectionHeader icon={<Bell size={18} color={colors.brandLight} />} title="Sessions & owner alerts" description="Every N hours a session runs the whole pipeline for a fixed window. A spoken alert on the PC repeats until you press 'I'm here'; this phone gets a notification too." />
        <Toggle label="Run sessions on a schedule" value={form.schedule.enabled} onChange={(v) => setSchedule({ enabled: v })} />
        <Select label="Attention alarm goes to" value={form.alerts.target || 'pc'} options={[{ value: 'pc', label: 'PC (spoken + Windows toast)' }, { value: 'phone', label: 'This phone (alarm notification)' }, { value: 'both', label: 'Both' }]} onChange={(v) => setAlerts({ target: v as 'pc' | 'phone' | 'both' })} />
        <Toggle label="Spoken alert" value={form.alerts.speak} onChange={(v) => setAlerts({ speak: v })} />
        <Toggle label="Windows toast" value={form.alerts.toast} onChange={(v) => setAlerts({ toast: v })} />
        <NumberField label="Session every (hours)" value={form.schedule.everyHours} min={1} onChange={(n) => setSchedule({ everyHours: n })} />
        <NumberField label="Session window (minutes)" value={form.schedule.windowMinutes} min={5} onChange={(n) => setSchedule({ windowMinutes: n })} />
        <NumberField label="Quiet hours start (0-23)" value={form.schedule.quietHoursStart} min={0} max={23} onChange={(n) => setSchedule({ quietHoursStart: n })} />
        <NumberField label="Quiet hours end (0-23, same as start = off)" value={form.schedule.quietHoursEnd} min={0} max={23} onChange={(n) => setSchedule({ quietHoursEnd: n })} />
        <NumberField label="Alert repeats until acknowledged" value={form.alerts.repeat} min={1} onChange={(n) => setAlerts({ repeat: n })} />
        <NumberField label="Seconds between repeats" value={form.alerts.intervalSec} min={10} onChange={(n) => setAlerts({ intervalSec: n })} />
        <Input label="Voice (installed Windows voice name, blank = default)" value={form.alerts.voice} onChangeText={(v) => setAlerts({ voice: v })} placeholder="Microsoft Zira Desktop" />
        <NumberField label="Max jobs per saved search" value={form.schedule.maxJobsPerSearch} min={1} onChange={(n) => setSchedule({ maxJobsPerSearch: n })} />
        <TextArea label="LinkedIn job search URLs scanned every session (one per line)" rows={3} value={(form.schedule.searchUrls || []).join('\n')} onChangeText={(t) => setSchedule({ searchUrls: t.split('\n').map((x) => x.trim()).filter(Boolean) })} autoCapitalize="none" placeholder="https://www.linkedin.com/jobs/search/?keywords=full%20stack%20engineer&f_AL=true&f_TPR=r86400" />
      </Card>

      <Card>
        <SectionHeader icon={<Bell size={18} color={colors.brandLight} />} title="LinkedIn email job alerts" description="Watch your mailbox for LinkedIn job-alert emails and scan the jobs they point to. Credentials go in backend/.env on the PC (EMAIL_USER, EMAIL_APP_PASSWORD)." />
        <Boxed title="Watch mailbox" hint="Polls the inbox on the interval below and processes new alerts automatically." value={form.emailAlerts.enabled} onChange={(v) => setEmail({ enabled: v })} />
        <NumberField label="Poll every (minutes)" value={form.emailAlerts.pollMinutes} min={1} onChange={(n) => setEmail({ pollMinutes: n })} />
        <Input label="Mailbox folder" value={form.emailAlerts.folder} onChangeText={(v) => setEmail({ folder: v })} autoCapitalize="none" />
        <NumberField label="Max jobs per alert" value={form.emailAlerts.maxJobsPerAlert} min={1} onChange={(n) => setEmail({ maxJobsPerAlert: n })} />
        <NumberField label="Auto-queue for Claude Desktop when pre-score ≥ (0 = off)" value={form.emailAlerts.autoQueueMinPreScore} min={0} max={100} onChange={(n) => setEmail({ autoQueueMinPreScore: n })} />
        <Input label="Alert senders (comma separated)" value={form.emailAlerts.senders.join(', ')} onChangeText={(t) => setEmail({ senders: t.split(',').map((x) => x.trim()).filter(Boolean) })} autoCapitalize="none" />
        <NumberField label="Later runs: only emails from the last (minutes)" value={form.emailAlerts.recentWindowMinutes} min={1} onChange={(n) => setEmail({ recentWindowMinutes: n })} />
        <NumberField label="Look back (days, first run)" value={form.emailAlerts.lookbackDays} min={1} onChange={(n) => setEmail({ lookbackDays: n })} />
        <Toggle label="Open 'See all jobs' and scan" value={form.emailAlerts.autoScan} onChange={(v) => setEmail({ autoScan: v })} />
        <Toggle label="Capture jobs linked in the email" value={form.emailAlerts.captureLinkedJobs} onChange={(v) => setEmail({ captureLinkedJobs: v })} />
        <Toggle label="Mark alert emails as read" value={form.emailAlerts.markSeen} onChange={(v) => setEmail({ markSeen: v })} />
      </Card>

      <Card>
        <SectionHeader icon={<Zap size={18} color={colors.brandLight} />} title="Auto-Apply" description="Control how AutoApply AI submits applications on your behalf" />
        <Boxed title="Enable Auto-Apply" hint="Automatically submit applications for matching jobs without manual approval" value={form.autoApply.enabled} onChange={(v) => setAutoApply({ enabled: v })} />
        <Boxed title="Require Approval for Screening Q&A" hint="Pause and wait for your approval before submitting AI-generated screening answers" value={form.autoApply.requireApprovalForScreeningQA} onChange={(v) => form.autoApply.enabled && setAutoApply({ requireApprovalForScreeningQA: v })} dim={!form.autoApply.enabled} />
      </Card>

      <Card>
        <SectionHeader icon={<Bell size={18} color={colors.brandLight} />} title="Notifications" description="How and when you receive updates about your applications" />
        <NumberField label={`Daily Digest Hour: ${String(form.notifications.dailyDigestHour).padStart(2, '0')}:00`} hint="Time (24h) to receive your daily application activity digest" value={form.notifications.dailyDigestHour} min={0} max={23} onChange={(n) => setNotifications({ dailyDigestHour: n })} />
        <Boxed title="Push Notifications" hint="Push notifications for status changes and new offers" value={form.notifications.enablePushNotifications} onChange={(v) => setNotifications({ enablePushNotifications: v })} />
      </Card>

      <Row style={{ justifyContent: 'flex-end', marginBottom: 20 }}>
        <Button title={save.isPending ? 'Saving…' : 'Save All Settings'} variant="primary" size="lg" onPress={() => save.mutate()} loading={save.isPending} icon={<Save size={16} color="#fff" />} />
      </Row>
    </Screen>
  );
};
