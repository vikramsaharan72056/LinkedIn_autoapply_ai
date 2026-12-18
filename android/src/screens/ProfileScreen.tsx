import React, { useState } from 'react';
import { Pressable, RefreshControl, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useMutation, useQuery } from '@tanstack/react-query';
import { BookOpen, Briefcase, ChevronRight, Code2, RefreshCw, Save } from 'lucide-react-native';
import { apiClient, errMsg } from '../lib/api';
import { keys } from '../lib/query';
import type { MoreStackParams } from '../navigation/AppNavigator';
import { Button, Card, Input, Mono, Muted, PageTitle, Row, Screen, Secondary, Spinner, TextArea, toast } from '../ui';
import { colors, font, radius } from '../theme';

/** The Profile page: LinkedIn data form, GitHub sync, master resume preview, link to the answer bank. */
export const ProfileScreen: React.FC = () => {
  const nav = useNavigation<NativeStackNavigationProp<MoreStackParams>>();
  const [form, setForm] = useState({ summary: '', skills: '', resumeText: '' });
  const resume = useQuery({ queryKey: keys.resume, queryFn: apiClient.getProfileResume });
  const master = useQuery({ queryKey: keys.masterResume, queryFn: apiClient.getMasterResume, retry: false });
  const sync = useMutation({ mutationFn: apiClient.syncGitHub, onSuccess: () => { toast.success('GitHub profile synced'); resume.refetch(); }, onError: (e) => toast.error(errMsg(e)) });
  const save = useMutation({
    mutationFn: () => apiClient.updateLinkedInProfile({ summary: form.summary, skills: form.skills.split(',').map((s) => s.trim()).filter(Boolean), experience: [], projects: [], education: [], resumeText: form.resumeText }),
    onSuccess: () => { toast.success('LinkedIn profile data saved'); resume.refetch(); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const resumeText: string = resume.data || '';
  return (
    <Screen refreshControl={<RefreshControl refreshing={resume.isFetching && !resume.isLoading} onRefresh={() => { resume.refetch(); master.refetch(); }} tintColor={colors.brandLight} />}>
      <PageTitle title="Profile" subtitle="Your resume data, used by Claude to generate applications" />
      <Card>
        <Row gap={10} style={{ marginBottom: 10 }}>
          <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: 'rgba(10,102,194,0.2)', alignItems: 'center', justifyContent: 'center' }}><Briefcase size={18} color="#0a66c2" /></View>
          <View><Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>LinkedIn Profile</Text><Muted size={font.xs}>Paste your profile data manually</Muted></View>
        </Row>
        <TextArea label="Professional Summary" rows={4} value={form.summary} onChangeText={(t) => setForm({ ...form, summary: t })} placeholder="Full Stack Engineer with 3+ years building scalable AI-powered applications..." />
        <Input label="Skills (comma-separated)" value={form.skills} onChangeText={(t) => setForm({ ...form, skills: t })} placeholder="NestJS, React, TypeScript, AWS, LangChain, PostgreSQL..." />
        <TextArea label="Full Resume Text" rows={10} value={form.resumeText} onChangeText={(t) => setForm({ ...form, resumeText: t })} placeholder="Paste your complete resume text here..." />
        <Button title={save.isPending ? 'Saving...' : 'Save Profile'} variant="primary" onPress={() => save.mutate()} loading={save.isPending} icon={<Save size={14} color="#fff" />} />
      </Card>
      <Card>
        <Row gap={10} style={{ marginBottom: 10 }}>
          <View style={{ width: 36, height: 36, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.05)', alignItems: 'center', justifyContent: 'center' }}><Code2 size={18} color={colors.textPrimary} /></View>
          <View><Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>GitHub Profile</Text><Muted size={font.xs}>Auto-sync repos and projects</Muted></View>
        </Row>
        <Secondary style={{ marginBottom: 12, lineHeight: 20 }}>Fetches your top 30 repos, their READMEs and pinned projects to build your tech narrative. GITHUB_USERNAME must be set in the backend .env on the PC.</Secondary>
        <Button title={sync.isPending ? 'Syncing...' : 'Sync GitHub Now'} variant="primary" onPress={() => sync.mutate()} loading={sync.isPending} icon={<RefreshCw size={14} color="#fff" />} />
      </Card>
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.md }}>📄 Master Resume</Text>
        <Muted size={font.xs} style={{ marginBottom: 10 }}>The source of truth Claude reads for every assessment{master.data?.source ? ` (${master.data.source})` : ''}{master.data?.variants?.length ? ` · variants: ${master.data.variants.join(', ')}` : ''}</Muted>
        {master.isLoading ? <Spinner /> : master.data?.text ? <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: 12, maxHeight: 360 }}><Mono>{master.data.text}</Mono></View> : <Muted>Not available.</Muted>}
      </Card>
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.md }}>📄 Synced Profile Preview</Text>
        <Muted size={font.xs} style={{ marginBottom: 10 }}>Profile text built from your LinkedIn data and GitHub sync</Muted>
        {resume.isLoading ? <Spinner /> : resumeText ? <View style={{ backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: 12, maxHeight: 300 }}><Mono>{resumeText}</Mono></View> : <Muted>No profile data yet. Add your LinkedIn data or sync GitHub above.</Muted>}
      </Card>
      <Pressable onPress={() => nav.navigate('AnswerBank')} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, backgroundColor: pressed ? colors.bgCardHover : colors.bgCard, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border })}>
        <BookOpen size={18} color={colors.brandLight} />
        <View style={{ flex: 1 }}><Text style={{ color: colors.textPrimary, fontWeight: '600' }}>Answer bank</Text><Muted size={font.xs}>Answers to LinkedIn screening questions, editable</Muted></View>
        <ChevronRight size={16} color={colors.textMuted} />
      </Pressable>
    </Screen>
  );
};
