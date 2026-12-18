import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Save, Trash2 } from 'lucide-react-native';
import { apiClient, errMsg } from '../lib/api';
import { keys } from '../lib/query';
import { Button, Card, Input, Muted, PageTitle, Row, Screen, Secondary, Spinner, TextArea, Toggle, toast } from '../ui';
import { colors, font } from '../theme';

const FIELDS: { label: string; key: string; type?: 'text' | 'number' }[] = [
  { label: 'Full name', key: 'fullName' },
  { label: 'Email', key: 'email' },
  { label: 'Phone (digits only)', key: 'phone' },
  { label: 'Phone country code', key: 'phoneCountryCode' },
  { label: 'City', key: 'city' },
  { label: 'State', key: 'state' },
  { label: 'Country', key: 'country' },
  { label: 'LinkedIn URL', key: 'linkedinUrl' },
  { label: 'GitHub URL', key: 'githubUrl' },
  { label: 'Portfolio URL', key: 'portfolioUrl' },
  { label: 'Notice period (text)', key: 'noticePeriod' },
  { label: 'Notice period (days)', key: 'noticePeriodDays', type: 'number' },
  { label: 'Current CTC (LPA)', key: 'currentCtcLpa', type: 'number' },
  { label: 'Expected CTC min (LPA)', key: 'expectedCtcLpaMin', type: 'number' },
  { label: 'Expected CTC max (LPA)', key: 'expectedCtcLpaMax', type: 'number' },
  { label: 'Expected CTC single (LPA)', key: 'expectedCtcSingleLpa', type: 'number' },
  { label: 'Total experience (years)', key: 'totalExperienceYears', type: 'number' },
  { label: 'Highest education', key: 'highestEducation' },
  { label: 'Gender (for forms)', key: 'gender' },
];
const TOGGLES = [
  { label: 'Open to remote', key: 'openToRemote' },
  { label: 'Open to relocation', key: 'openToRelocation' },
  { label: 'Requires visa sponsorship', key: 'requiresVisaSponsorship' },
  { label: 'Legally authorised to work', key: 'legallyAuthorized' },
];

/** A bank row with its own draft so editing one answer does not re-render the whole list. */
const BankRow: React.FC<{ question: string; answer: string; source: string; uses: number; onSave: (a: string) => void; onDelete: () => void }> = ({ question, answer, source, uses, onSave, onDelete }) => {
  const [draft, setDraft] = useState(answer);
  return (
    <View style={{ paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
      <Text style={{ color: colors.textPrimary, fontSize: font.sm }}>{question}</Text>
      <Row gap={6} style={{ marginTop: 4 }}>
        <View style={{ flex: 1 }}>
          <Input value={draft} onChangeText={setDraft} onBlur={() => draft !== answer && onSave(draft)} placeholder="Answer" style={{ paddingVertical: 6, marginBottom: 0 }} />
        </View>
        <Pressable onPress={onDelete} hitSlop={8}><Trash2 size={16} color={colors.textMuted} /></Pressable>
      </Row>
      <Muted size={font.xs} style={answer ? undefined : { color: colors.yellow, fontWeight: '700' }}>{answer ? `${source} · used ${uses}×` : 'needs your answer'}</Muted>
    </View>
  );
};

/** Edits the two sources the Easy Apply engine answers from: the structured profile and the question bank. */
export const AnswerBankScreen: React.FC = () => {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: keys.settings, queryFn: apiClient.getSettings });
  const bank = useQuery({ queryKey: keys.answerBank, queryFn: apiClient.getAnswerBank });
  const [profile, setProfile] = useState<any | null>(null);
  const [skillsText, setSkillsText] = useState<string | null>(null);
  const [canned, setCanned] = useState<string | null>(null);
  const [newQ, setNewQ] = useState('');
  const [newA, setNewA] = useState('');
  const p = profile ?? settings.data?.profile ?? null;
  const skillsValue = skillsText ?? Object.entries(p?.experienceYears || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  const cannedValue = canned ?? (typeof p?.cannedAnswers === 'string' ? p.cannedAnswers : JSON.stringify(p?.cannedAnswers || {}, null, 2));
  const saveProfile = useMutation({
    mutationFn: () => {
      const experienceYears: Record<string, number> = {};
      skillsValue.split('\n').forEach((line) => {
        const m = line.match(/^\s*([^:]+?)\s*:\s*(\d+(\.\d+)?)\s*$/);
        if (m) experienceYears[m[1].toLowerCase()] = parseFloat(m[2]);
      });
      let cannedAnswers: any = p.cannedAnswers;
      try {
        cannedAnswers = JSON.parse(cannedValue);
      } catch {
        cannedAnswers = cannedValue;
      }
      return apiClient.updateSettings({ profile: { ...p, experienceYears, cannedAnswers } });
    },
    onSuccess: () => { toast.success('Profile saved'); qc.invalidateQueries({ queryKey: keys.settings }); },
    onError: (e) => toast.error(errMsg(e)),
  });
  const upsert = useMutation({ mutationFn: ({ q, a }: { q: string; a: string }) => apiClient.upsertAnswer(q, a), onSuccess: () => { qc.invalidateQueries({ queryKey: keys.answerBank }); setNewQ(''); setNewA(''); }, onError: (e) => toast.error(errMsg(e)) });
  const remove = useMutation({ mutationFn: (q: string) => apiClient.deleteAnswer(q), onSuccess: () => qc.invalidateQueries({ queryKey: keys.answerBank }), onError: (e) => toast.error(errMsg(e)) });
  const set = (k: string, v: any) => setProfile({ ...p, [k]: v });
  const sorted = [...(bank.data || [])].sort((a, b) => (a.answer ? 1 : 0) - (b.answer ? 1 : 0));
  return (
    <Screen>
      <PageTitle title="Answer bank" subtitle="Every Easy Apply field is answered from this profile first, then from the bank, then by Claude with the job context." />
      {!p ? <Card><Spinner /></Card> : (
        <Card>
          <Row gap={8} style={{ marginBottom: 10 }}>
            <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg, flex: 1 }}>Form answer profile</Text>
            <Button title="Save profile" size="sm" variant="primary" onPress={() => saveProfile.mutate()} loading={saveProfile.isPending} icon={<Save size={13} color="#fff" />} />
          </Row>
          <Secondary style={{ marginBottom: 10 }}>Keep it accurate; recruiters screen on these numbers.</Secondary>
          {FIELDS.map((f) => (
            <Input key={f.key} label={f.label} value={p[f.key] === undefined || p[f.key] === null ? '' : String(p[f.key])} keyboardType={f.type === 'number' ? 'numeric' : 'default'} autoCapitalize="none" onChangeText={(t) => set(f.key, f.type === 'number' ? parseFloat(t || '0') : t)} />
          ))}
          {TOGGLES.map((t) => <Toggle key={t.key} label={t.label} value={!!p[t.key]} onChange={(v) => set(t.key, v)} />)}
          <TextArea label="Years per skill (one per line: skill: years)" rows={8} value={skillsValue} onChangeText={setSkillsText} autoCapitalize="none" style={{ fontFamily: 'monospace', fontSize: font.sm }} />
          <TextArea label="Canned answers (JSON: key -> text)" rows={8} value={cannedValue} onChangeText={setCanned} autoCapitalize="none" style={{ fontFamily: 'monospace', fontSize: font.sm }} />
        </Card>
      )}
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Answer bank</Text>
        <Secondary style={{ marginBottom: 10 }}>Each unique screening question is answered once and reused. Answers you add here override anything Claude guessed.</Secondary>
        <Input placeholder="Question as LinkedIn asks it" value={newQ} onChangeText={setNewQ} />
        <Input placeholder="Answer" value={newA} onChangeText={setNewA} />
        <Button title="Add" size="sm" variant="primary" disabled={!newQ || !newA} onPress={() => upsert.mutate({ q: newQ, a: newA })} icon={<Plus size={13} color="#fff" />} style={{ alignSelf: 'flex-start', marginBottom: 10 }} />
        {bank.isLoading ? <Spinner /> : sorted.length === 0 ? <Muted>Empty. It fills up as you apply.</Muted> : sorted.map((e) => (
          <BankRow key={e.question} question={e.question} answer={e.answer} source={e.source} uses={e.uses} onSave={(a) => upsert.mutate({ q: e.question, a })} onDelete={() => remove.mutate(e.question)} />
        ))}
      </Card>
    </Screen>
  );
};
