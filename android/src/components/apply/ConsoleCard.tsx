import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { Terminal } from 'lucide-react-native';
import { apiClient } from '../../lib/api';
import { keys } from '../../lib/query';
import { live, type LogLine } from '../../lib/socket';
import { Card, Muted, Row, Spinner } from '../../ui';
import { colors, font, radius } from '../../theme';

/** The engine log: socket hunt:status lines, newest at the bottom like the board. */
export const ConsoleCard: React.FC = () => {
  const [lines, setLines] = useState<LogLine[]>(() => [...live.log].reverse());
  useEffect(() => live.onLog(() => setLines([...live.log].reverse().slice(-150))), []);
  const applyState = useQuery({ queryKey: keys.applyState, queryFn: apiClient.getApplyState, refetchInterval: 4000, retry: false });
  return (
    <Card>
      <Row gap={8} style={{ marginBottom: 8 }}>
        <Terminal size={14} color={colors.textMuted} />
        <Muted size={font.xs} style={{ fontWeight: '600', textTransform: 'uppercase', flex: 1 }}>Engine log</Muted>
        {applyState.data?.running ? (
          <Row gap={6}><Spinner /><Text style={{ color: colors.brandLight, fontSize: font.xs }}>{applyState.data.stepTitle || applyState.data.stage}</Text></Row>
        ) : null}
      </Row>
      <View style={{ backgroundColor: colors.bgPrimary, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, padding: 10, maxHeight: 260 }}>
        {lines.length === 0 ? (
          <Muted>Waiting for activity...</Muted>
        ) : (
          lines.slice(-40).map((l, i) => (
            <Text key={i} style={{ fontFamily: 'monospace', fontSize: 11, lineHeight: 16 }}>
              <Text style={{ color: colors.textMuted }}>[{l.timestamp}] </Text>
              <Text style={{ color: l.stage === 'error' ? colors.red : l.stage === 'completed' ? colors.green : colors.brandLight }}>{l.stage} </Text>
              <Text style={{ color: colors.textSecondary }}>{l.status}</Text>
            </Text>
          ))
        )}
      </View>
    </Card>
  );
};
