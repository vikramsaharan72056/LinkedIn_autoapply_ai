import React, { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Wifi } from 'lucide-react-native';
import { apiClient, errMsg } from '../lib/api';
import { live } from '../lib/socket';
import { loadConnection, saveConnection, DEFAULT_BACKEND_URL } from '../lib/storage';
import { Button, Card, Input, Muted, PageTitle, Row, Screen, Secondary, toast } from '../ui';
import { colors } from '../theme';

/** Where the backend lives and the API token. Mirrors nothing on the board: the board runs on the same PC. */
export const ConnectionScreen: React.FC = () => {
  const qc = useQueryClient();
  const [url, setUrl] = useState(DEFAULT_BACKEND_URL);
  const [token, setToken] = useState('');
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  useEffect(() => {
    loadConnection().then((c) => {
      setUrl(c.url);
      setToken(c.token);
    });
  }, []);
  const save = async () => {
    await saveConnection({ url, token });
    await live.connect();
    qc.clear();
    toast.success('Connection saved');
  };
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      await saveConnection({ url, token });
      const stats = await apiClient.ping();
      setResult(`Connected: ${stats.total} applications on record`);
      await live.connect();
      qc.clear();
    } catch (e) {
      setResult(`Failed: ${errMsg(e)}`);
    } finally {
      setTesting(false);
    }
  };
  return (
    <Screen>
      <PageTitle title="Connection" subtitle="The AutoApply backend runs on your PC. The phone reaches it over Wi-Fi or Tailscale." />
      <Card>
        <Input label="Backend URL" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="http://192.168.31.69:3000" hint="PC address on the same Wi-Fi, or its Tailscale address. Port 3000." />
        <Input label="API token" value={token} onChangeText={setToken} autoCapitalize="none" autoCorrect={false} secureTextEntry placeholder="shown on the board's Settings page" hint="Required for any request that does not come from the PC itself." />
        <Row gap={8}>
          <Button title="Test" variant="secondary" onPress={test} loading={testing} icon={<Wifi size={14} color="#fff" />} />
          <Button title="Save" variant="primary" onPress={save} />
        </Row>
        {result ? <Secondary style={{ marginTop: 10, color: result.startsWith('Failed') ? colors.red : colors.green }}>{result}</Secondary> : null}
      </Card>
      <Card>
        <Text style={{ color: colors.textPrimary, fontWeight: '700', marginBottom: 6 }}>If the phone cannot reach the PC</Text>
        <Muted>1. Both on the same Wi-Fi? The PC's address is in the board's Settings page.</Muted>
        <Muted>2. Windows Firewall: allow Node.js on private networks when it asks, or add an inbound rule for port 3000.</Muted>
        <Muted>3. Away from home: install Tailscale on the PC and the phone and use the PC's Tailscale address here.</Muted>
      </Card>
    </Screen>
  );
};
