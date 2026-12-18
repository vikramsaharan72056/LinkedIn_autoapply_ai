import React from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Hand, Volume2 } from 'lucide-react-native';
import { apiClient, errMsg } from '../../lib/api';
import { keys } from '../../lib/query';
import { Button, toast } from '../../ui';
import { font, radius, spacing } from '../../theme';

/** The red "pay attention" banner with the "I'm here" acknowledgement, same as the board. */
export const AlertBanner: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.alerts, queryFn: apiClient.alertsStatus, refetchInterval: 8000, retry: false });
  const ack = useMutation({ mutationFn: apiClient.ackAlerts, onSuccess: () => { toast.success('Acknowledged. Alerts stopped.'); qc.invalidateQueries({ queryKey: keys.alerts }); }, onError: (e) => toast.error(errMsg(e)) });
  const active = q.data?.active || [];
  if (!active.length) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: spacing.md, marginBottom: spacing.md, borderRadius: radius.md, backgroundColor: '#b91c1c' }}>
      <Volume2 size={18} color="#fff" />
      <View style={{ flex: 1 }}>
        {active.map((a) => <Text key={a.id} style={{ color: '#fff', fontSize: font.md, fontWeight: '600' }}>{a.text}</Text>)}
      </View>
      <Button title="I'm here" size="sm" onPress={() => ack.mutate()} loading={ack.isPending} icon={<Hand size={13} color="#991b1b" />} style={{ backgroundColor: '#fff' }} textColor="#991b1b" />
    </View>
  );
};
