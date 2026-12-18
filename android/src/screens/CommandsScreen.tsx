import React from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react-native';
import { apiClient, errMsg, type CommandRecord } from '../lib/api';
import { keys } from '../lib/query';
import { Badge, Button, Card, Empty, Mono, Muted, PageTitle, Row, Screen, Secondary, Spinner, toast } from '../ui';
import { colors, font, radius } from '../theme';
import { CommandBar } from '../components/CommandBar';

const statusBadge = (s: CommandRecord['status']) => (s === 'done' ? 'applied' : s === 'failed' ? 'rejected' : s === 'pending' ? 'shortlisted' : s === 'rejected' ? 'viewed' : 'pending');

/** The command bar plus the full history and the catalog of what it understands. */
export const CommandsScreen: React.FC = () => {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: [...keys.commands, 'all'], queryFn: () => apiClient.commandsList(60), refetchInterval: 6000, retry: false });
  const catalog = useQuery({ queryKey: ['commands-catalog'], queryFn: apiClient.commandsCatalog, staleTime: 10 * 60_000, retry: false });
  const confirm = useMutation({ mutationFn: (id: string) => apiClient.commandConfirm(id), onSuccess: () => { toast.show('Running...'); qc.invalidateQueries({ queryKey: keys.commands }); }, onError: (e) => toast.error(errMsg(e)) });
  const reject = useMutation({ mutationFn: (id: string) => apiClient.commandReject(id), onSuccess: () => qc.invalidateQueries({ queryKey: keys.commands }), onError: (e) => toast.error(errMsg(e)) });
  return (
    <Screen refreshControl={<RefreshControl refreshing={list.isFetching && !list.isLoading} onRefresh={() => { list.refetch(); }} tintColor={colors.brandLight} />}>
      <PageTitle title="Commands" subtitle="Tell the system what to do. Safe actions run at once; outward ones wait for your confirmation." />
      <CommandBar />
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg, marginBottom: 8 }}>History</Text>
        {list.isLoading ? <Spinner /> : (list.data || []).length === 0 ? <Empty text="No commands yet" /> : (list.data || []).map((c, i) => (
          <View key={c.id} style={{ paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: colors.border }}>
            <Row gap={6} wrap>
              <Badge variant={statusBadge(c.status)}>{c.status}</Badge>
              <Muted size={font.xs}>{new Date(c.createdAt).toLocaleString()} · {c.source}</Muted>
            </Row>
            <Text style={{ color: colors.textPrimary, fontSize: font.sm, marginTop: 4 }}>{c.text}</Text>
            {c.status === 'pending' ? (
              <View style={{ marginTop: 6, padding: 8, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.yellow }}>
                <Secondary size={font.sm}>{c.preview}</Secondary>
                <Row gap={8} style={{ marginTop: 6 }}>
                  <Button title="Confirm and run" size="sm" variant="primary" onPress={() => confirm.mutate(c.id)} disabled={confirm.isPending} icon={<Check size={13} color="#fff" />} />
                  <Button title="Drop" size="sm" variant="ghost" onPress={() => reject.mutate(c.id)} disabled={reject.isPending} icon={<X size={13} color={colors.textSecondary} />} />
                </Row>
              </View>
            ) : c.result ? <Mono style={{ marginTop: 4 }}>{c.result.length > 600 ? `${c.result.slice(0, 600)}…` : c.result}</Mono> : null}
          </View>
        ))}
      </Card>
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg, marginBottom: 8 }}>What it understands</Text>
        {(catalog.data || []).map((a) => (
          <View key={a.id} style={{ marginBottom: 8 }}>
            <Row gap={6} wrap>
              <Text style={{ color: colors.textPrimary, fontSize: font.sm, fontWeight: '600' }}>{a.title}</Text>
              {a.risk === 'outward' ? <Badge variant="shortlisted">asks for confirmation</Badge> : null}
            </Row>
            <Secondary size={font.xs}>{a.description}</Secondary>
            <Muted size={font.xs}>e.g. {a.examples.map((e) => `"${e}"`).join(', ')}</Muted>
          </View>
        ))}
      </Card>
    </Screen>
  );
};
