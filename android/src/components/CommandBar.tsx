import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronDown, ChevronUp, Send, Terminal, X } from 'lucide-react-native';
import { apiClient, errMsg, type CommandRecord } from '../lib/api';
import { keys } from '../lib/query';
import { Badge, Button, Card, Input, Mono, Muted, Row, Spinner, toast } from '../ui';
import { colors, font, radius, spacing } from '../theme';

const statusBadge = (s: CommandRecord['status']) => (s === 'done' ? 'applied' : s === 'failed' ? 'rejected' : s === 'pending' ? 'shortlisted' : s === 'rejected' ? 'viewed' : 'pending');
const EXAMPLES = ['status', 'scan everything', 'show jobs above 70', 'apply to jobs above 60, top 3', 'prepare HR messages', 'check my connection requests', "publish today's post"];

/** Type what the system should do. Safe actions run at once; outward ones wait below for Confirm. */
export const CommandBar: React.FC = () => {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [last, setLast] = useState<{ explanation: string; suggestions?: string[]; recordId?: string } | null>(null);
  const commands = useQuery({ queryKey: keys.commands, queryFn: () => apiClient.commandsList(12), refetchInterval: 4000, retry: false });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: keys.commands });
    qc.invalidateQueries({ queryKey: keys.jobs });
    qc.invalidateQueries({ queryKey: keys.outreach });
    qc.invalidateQueries({ queryKey: keys.autopilot });
  };
  const run = useMutation({
    mutationFn: (t: string) => apiClient.commandRun(t),
    onSuccess: (r) => {
      if (!r.record) {
        setLast({ explanation: r.parsed.explanation, suggestions: r.parsed.suggestions });
        return;
      }
      setLast({ explanation: r.parsed.explanation, recordId: r.record.id });
      setText('');
      if (r.record.status === 'pending') toast.show(`Needs your confirmation below: ${r.parsed.explanation}`);
      else toast.success(r.parsed.explanation);
      refresh();
    },
    onError: (e) => toast.error(errMsg(e)),
  });
  const confirm = useMutation({ mutationFn: (id: string) => apiClient.commandConfirm(id), onSuccess: () => { toast.show('Running...'); refresh(); }, onError: (e) => toast.error(errMsg(e)) });
  const reject = useMutation({ mutationFn: (id: string) => apiClient.commandReject(id), onSuccess: refresh, onError: (e) => toast.error(errMsg(e)) });

  const all = commands.data || [];
  const pending = all.filter((c) => c.status === 'pending');
  const running = all.filter((c) => c.status === 'running');
  const lastRecord = last?.recordId ? all.find((c) => c.id === last.recordId) : undefined;
  const history = all.filter((c) => c.status !== 'pending').slice(0, 6);

  return (
    <Card>
      <Row gap={8}>
        <Terminal size={18} color={colors.brandLight} />
        <View style={{ flex: 1 }}>
          <Input placeholder='e.g. "apply to jobs above 60"' value={text} onChangeText={setText} onSubmitEditing={() => text.trim() && !run.isPending && run.mutate(text.trim())} returnKeyType="send" style={{ marginBottom: 0 }} />
        </View>
        <Button title="Run" variant="primary" onPress={() => text.trim() && run.mutate(text.trim())} disabled={run.isPending || !text.trim()} loading={run.isPending} icon={<Send size={14} color="#fff" />} />
      </Row>
      <Row gap={6} wrap style={{ marginTop: 8 }}>
        {EXAMPLES.map((ex) => (
          <Pressable key={ex} onPress={() => setText(ex)} style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bgSecondary }}>
            <Text style={{ color: colors.textSecondary, fontSize: font.xs }}>{ex}</Text>
          </Pressable>
        ))}
        <Pressable onPress={() => run.mutate('help')} style={{ paddingHorizontal: 8, paddingVertical: 3 }}><Text style={{ color: colors.brandLight, fontSize: font.xs }}>help</Text></Pressable>
      </Row>

      {last && !last.recordId ? (
        <View style={{ marginTop: 8 }}>
          <Text style={{ color: colors.yellow, fontSize: font.sm }}>{last.explanation}.</Text>
          {last.suggestions?.length ? (
            <Row gap={6} wrap style={{ marginTop: 4 }}>
              <Muted size={font.xs}>Try:</Muted>
              {last.suggestions.map((s) => <Pressable key={s} onPress={() => setText(s)}><Text style={{ color: colors.brandLight, fontSize: font.xs }}>{s}</Text></Pressable>)}
            </Row>
          ) : null}
        </View>
      ) : null}
      {lastRecord ? (
        <View style={{ marginTop: 8 }}>
          <Row gap={6}>
            <Badge variant={statusBadge(lastRecord.status)}>{lastRecord.status}</Badge>
            <Text style={{ color: colors.textPrimary, fontSize: font.sm, fontWeight: '700', flex: 1 }}>{last?.explanation}</Text>
            {lastRecord.status === 'running' ? <Spinner /> : null}
          </Row>
          {lastRecord.result ? <View style={{ maxHeight: 220, marginTop: 6 }}><Mono>{lastRecord.result}</Mono></View> : null}
        </View>
      ) : null}
      {running.filter((c) => c.id !== lastRecord?.id).map((c) => (
        <Row key={c.id} gap={6} style={{ marginTop: 6 }}><Spinner /><Muted>{c.text}</Muted></Row>
      ))}

      {pending.length > 0 ? (
        <View style={{ marginTop: spacing.md }}>
          <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase', marginBottom: 6 }}>Waiting for your confirmation</Muted>
          {pending.map((c) => (
            <View key={c.id} style={{ borderWidth: 1, borderColor: colors.yellow, borderRadius: radius.sm, padding: 10, marginBottom: 8 }}>
              <Muted size={font.xs}>You said: "{c.text}"</Muted>
              <Text style={{ color: colors.textPrimary, fontSize: font.sm, marginVertical: 6 }}>{c.preview}</Text>
              <Row gap={8}>
                <Button title="Confirm and run" size="sm" variant="primary" onPress={() => confirm.mutate(c.id)} disabled={confirm.isPending} icon={<Check size={13} color="#fff" />} />
                <Button title="Drop" size="sm" variant="ghost" onPress={() => reject.mutate(c.id)} disabled={reject.isPending} icon={<X size={13} color={colors.textSecondary} />} />
              </Row>
            </View>
          ))}
        </View>
      ) : null}

      {history.length > 0 ? (
        <View style={{ marginTop: 10 }}>
          <Pressable onPress={() => setShowHistory((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {showHistory ? <ChevronUp size={12} color={colors.textMuted} /> : <ChevronDown size={12} color={colors.textMuted} />}
            <Muted size={font.xs}>recent commands ({history.length})</Muted>
          </Pressable>
          {showHistory ? history.map((c) => (
            <Row key={c.id} gap={6} wrap style={{ marginTop: 4 }}>
              <Badge variant={statusBadge(c.status)}>{c.status}</Badge>
              <Muted size={font.xs}>{new Date(c.createdAt).toLocaleTimeString()} · {c.text}</Muted>
              {c.result ? <Muted size={font.xs}>· {c.result.split('\n')[0].slice(0, 100)}</Muted> : null}
            </Row>
          )) : null}
        </View>
      ) : null}
    </Card>
  );
};
