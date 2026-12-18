import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PenLine, Send } from 'lucide-react-native';
import { apiClient, assetUrl, errMsg, type PostRecord } from '../../lib/api';
import { keys } from '../../lib/query';
import { Badge, Button, Card, Muted, Row, Secondary, TextArea, toast } from '../../ui';
import { colors, font, radius } from '../../theme';

/** Today's LinkedIn post: edit, re-score, regenerate the card, approve (publishes through the app on the PC), skip. */
export const PostCard: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.postToday, queryFn: apiClient.postToday, refetchInterval: 30000, retry: false });
  const p: PostRecord | null | undefined = q.data?.today;
  const [text, setText] = useState('');
  const [editedFor, setEditedFor] = useState('');
  const key = p ? `${p.id}:${p.updatedAt}` : '';
  if (p && key !== editedFor) {
    setEditedFor(key);
    setText(p.text);
  }
  const inv = () => qc.invalidateQueries({ queryKey: keys.postToday });
  const approve = useMutation({ mutationFn: ({ id, t }: { id: string; t: string }) => apiClient.postApprove(id, t), onSuccess: (r) => { if (r.status === 'published') toast.success('Posted on LinkedIn'); else toast.error(r.error || `Post ${r.status}`); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const rescore = useMutation({ mutationFn: ({ id, t }: { id: string; t: string }) => apiClient.postRescore(id, t), onSuccess: (r) => { toast.show(`Human score ${r.humanScore} (${r.verdict})`); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const regen = useMutation({ mutationFn: (id: string) => apiClient.postRegenerateImage(id), onSuccess: () => { toast.show('Card image regenerated'); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const skip = useMutation({ mutationFn: (id: string) => apiClient.postSkip(id), onSuccess: () => { toast.show("Today's post skipped"); inv(); }, onError: (e) => toast.error(errMsg(e)) });
  const busy = approve.isPending || p?.status === 'publishing';
  const color = p ? (p.verdict === 'PASS' ? colors.green : p.verdict === 'REVIEW' ? colors.yellow : colors.red) : colors.textMuted;
  const hasPlaceholders = /\{\{[^}]+\}\}/.test(text);
  return (
    <Card accent={p && ['draft', 'needs_input', 'needs_rewrite'].includes(p.status) ? colors.yellow : undefined}>
      <Row gap={8} style={{ marginBottom: 8 }} wrap>
        <PenLine size={16} color={p ? color : colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase' }}>Today's post</Muted>
        {p ? <Badge variant={p.status === 'published' ? 'applied' : p.status === 'failed' || p.status === 'skipped' ? 'rejected' : 'pending'}>{p.status.replace(/_/g, ' ')}</Badge> : null}
        {p ? <Text style={{ color, fontSize: font.xs }}>human score {p.humanScore} {p.verdict}{p.hookName ? ` · ${p.hookName}` : ''}{p.type ? ` · ${p.type}` : ''}</Text> : null}
      </Row>
      {!p ? (
        <Secondary>Not written yet. The morning session asks Claude Desktop for it; or on the PC ask Claude Desktop: "Write today's LinkedIn post".</Secondary>
      ) : (
        <View>
          <TextArea rows={9} value={text} onChangeText={setText} editable={p.status !== 'published' && !busy} />
          {p.imageUrl ? <Image source={{ uri: assetUrl(p.imageUrl, p.updatedAt) }} style={{ width: '100%', aspectRatio: 1200 / 628, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, marginBottom: 8 }} contentFit="cover" /> : null}
          {p.flags.length > 0 && p.status !== 'published' ? <Text style={{ color: colors.yellow, fontSize: font.xs }}>{p.flags.slice(0, 3).join(' · ')}</Text> : null}
          {hasPlaceholders ? <Text style={{ color: colors.yellow, fontSize: font.xs }}>Fill the {'{{...}}'} placeholders before approving.</Text> : null}
          {p.error ? <Text style={{ color: colors.red, fontSize: font.xs }}>{p.error}</Text> : null}
          {p.notes ? <Muted size={font.xs}>{p.notes}</Muted> : null}
          <Row gap={6} wrap style={{ marginTop: 8 }}>
            {p.status !== 'published' && p.status !== 'skipped' ? <Button title={p.status === 'failed' ? 'Retry post' : 'Approve & post'} size="sm" variant="primary" onPress={() => approve.mutate({ id: p.id, t: text })} disabled={busy || hasPlaceholders} loading={busy} icon={<Send size={13} color="#fff" />} /> : null}
            {p.status !== 'published' ? <Button title="Re-score" size="sm" variant="secondary" onPress={() => rescore.mutate({ id: p.id, t: text })} disabled={rescore.isPending || busy} loading={rescore.isPending} /> : null}
            {p.status !== 'published' ? <Button title="Regenerate image" size="sm" variant="ghost" onPress={() => regen.mutate(p.id)} disabled={regen.isPending || busy} loading={regen.isPending} /> : null}
            {p.status !== 'published' && p.status !== 'skipped' ? <Button title="Skip today" size="sm" variant="ghost" onPress={() => skip.mutate(p.id)} disabled={busy} /> : null}
            {p.status === 'published' ? <Muted size={font.xs}>Published {p.publishedAt ? new Date(p.publishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</Muted> : null}
          </Row>
        </View>
      )}
    </Card>
  );
};
