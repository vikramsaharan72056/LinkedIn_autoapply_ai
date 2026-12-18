import React, { useState } from 'react';
import { Linking, Pressable, Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ExternalLink, Rss, X } from 'lucide-react-native';
import { apiClient, errMsg, type FeedLeadStatus } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Card, Checkbox, Muted, Row, Secondary, toast } from '../../ui';
import { colors, font } from '../../theme';

/** Hiring posts picked from the home feed without a LinkedIn job behind them: author, text, emails, links, for the owner to act on. */
export const FeedLeadsCard: React.FC = () => {
  const qc = useQueryClient();
  const [showHandled, setShowHandled] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const leads = useQuery({ queryKey: keys.feedLeads, queryFn: () => apiClient.feedLeads(), refetchInterval: 30000, retry: false });
  const setStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: FeedLeadStatus }) => apiClient.setFeedLead(id, status),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.feedLeads }),
    onError: (e) => toast.error(errMsg(e)),
  });
  const open = useMutation({ mutationFn: (id: string) => apiClient.openFeedLead(id), onSuccess: () => toast.show('Opened in the LinkedIn app on the PC'), onError: (e) => toast.error(errMsg(e)) });
  const all = leads.data || [];
  const active = all.filter((l) => l.status === 'new' || l.status === 'imported');
  const list = showHandled ? all : active;
  if (!all.length) return null;
  return (
    <Card>
      <Row gap={8} style={{ marginBottom: 4 }}>
        <Rss size={18} color={colors.brandLight} />
        <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.lg }}>Feed leads</Text>
        <Muted>({active.length} to act on)</Muted>
      </Row>
      <Muted size={font.xs} style={{ marginBottom: 6 }}>Hiring posts from your home feed without a LinkedIn job behind them: message the author, email the address or follow the link, then mark the lead.</Muted>
      <Row gap={8} style={{ marginBottom: 4 }}>
        <Checkbox checked={showHandled} onChange={setShowHandled} label="show contacted / dismissed" />
      </Row>
      {list.length === 0 ? (
        <Muted>Nothing new from the feed.</Muted>
      ) : (
        list.map((l) => (
          <View key={l.id} style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 8 }}>
            <Row gap={8} align="flex-start">
              <View style={{ flex: 1 }}>
                <Text style={{ color: colors.textPrimary, fontWeight: '600', fontSize: font.md }}>{l.author.name || 'Unknown author'}</Text>
                {l.author.headline ? <Secondary size={font.xs}>{l.author.headline}</Secondary> : null}
                <Row gap={4} wrap style={{ marginTop: 4 }}>
                  {l.hiringMatches.slice(0, 3).map((h) => (
                    <Text key={h} style={{ color: colors.yellow, fontSize: font.xs, borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingHorizontal: 6 }}>{h}</Text>
                  ))}
                  <Badge variant={l.status === 'new' ? 'pending' : l.status === 'imported' ? 'viewed' : 'applied'}>{l.status}</Badge>
                  <Muted size={font.xs}>seen {l.timesSeen}×</Muted>
                </Row>
                <Pressable onPress={() => setOpenId(openId === l.id ? null : l.id)}>
                  <Secondary size={font.xs} style={{ marginTop: 6 }}>{openId === l.id ? l.text : `${l.text.slice(0, 220)}${l.text.length > 220 ? '…' : ''}`}</Secondary>
                </Pressable>
                {l.emails.map((e) => (
                  <Pressable key={e} onPress={() => Linking.openURL(`mailto:${e}`)}>
                    <Text style={{ color: colors.blue, fontSize: font.xs, marginTop: 4 }}>{e}</Text>
                  </Pressable>
                ))}
                {l.externalLinks.slice(0, 3).map((u) => (
                  <Pressable key={u} onPress={() => Linking.openURL(u)}>
                    <Text style={{ color: colors.blue, fontSize: font.xs, marginTop: 4 }} numberOfLines={1}>{u.replace(/^https?:\/\//, '')}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={{ gap: 12, alignItems: 'center' }}>
                <Pressable onPress={() => open.mutate(l.id)} hitSlop={8}><ExternalLink size={16} color={colors.textMuted} /></Pressable>
                {l.status !== 'contacted' ? <Pressable onPress={() => setStatus.mutate({ id: l.id, status: 'contacted' })} hitSlop={8}><Check size={16} color={colors.textMuted} /></Pressable> : null}
                {l.status !== 'dismissed' ? <Pressable onPress={() => setStatus.mutate({ id: l.id, status: 'dismissed' })} hitSlop={8}><X size={16} color={colors.textMuted} /></Pressable> : null}
              </View>
            </Row>
          </View>
        ))
      )}
    </Card>
  );
};
