import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Switch,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getBackendUrl,
  saveBackendUrl,
  getAutoApplyEnabled,
  saveAutoApplyEnabled,
  DEFAULT_BACKEND_URL,
  STORAGE_KEYS,
} from '../config';
import { testConnection, getStats } from '../api';
import { scheduleDailyDigest } from '../services/DailyDigest';

export function SettingsScreen() {
  const [backendUrl, setBackendUrl] = useState(DEFAULT_BACKEND_URL);
  const [autoApply, setAutoApply] = useState(true);
  const [digestHour, setDigestHour] = useState('9');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'idle' | 'ok' | 'fail'>('idle');

  useEffect(() => {
    loadSettings();
  }, []);

  async function loadSettings() {
    const url = await getBackendUrl();
    const auto = await getAutoApplyEnabled();
    const hour = await AsyncStorage.getItem(STORAGE_KEYS.DIGEST_HOUR);
    setBackendUrl(url);
    setAutoApply(auto);
    setDigestHour(hour || '9');
  }

  async function handleTestConnection() {
    setTesting(true);
    setConnectionStatus('idle');
    try {
      const ok = await testConnection();
      setConnectionStatus(ok ? 'ok' : 'fail');
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      await saveBackendUrl(backendUrl.trim());
      await saveAutoApplyEnabled(autoApply);
      const hour = parseInt(digestHour, 10);
      if (!isNaN(hour) && hour >= 0 && hour <= 23) {
        await AsyncStorage.setItem(STORAGE_KEYS.DIGEST_HOUR, String(hour));
        await scheduleDailyDigest(hour);
      }
      Alert.alert('Saved', 'Settings saved successfully.');
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={s.container}>
      <ScrollView showsVerticalScrollIndicator={false}>
        <View style={s.header}>
          <Text style={s.title}>Settings</Text>
          <Text style={s.subtitle}>Configure your AutoApply AI preferences</Text>
        </View>

        {/* Backend Connection */}
        <View style={s.section}>
          <Text style={s.sectionTitle}>Backend Connection</Text>
          <Text style={s.label}>Backend URL</Text>
          <TextInput
            style={s.input}
            value={backendUrl}
            onChangeText={setBackendUrl}
            placeholder="http://192.168.1.100:3000"
            placeholderTextColor="#555"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />
          <Text style={s.hint}>
            Find your PC's local IP: run `ipconfig` on Windows or `ifconfig` on Mac/Linux
          </Text>
          <TouchableOpacity
            style={[
              s.testBtn,
              connectionStatus === 'ok' && s.testBtnOk,
              connectionStatus === 'fail' && s.testBtnFail,
            ]}
            onPress={handleTestConnection}
            disabled={testing}
          >
            {testing ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={s.testBtnText}>
                {connectionStatus === 'ok'
                  ? '✅ Connected'
                  : connectionStatus === 'fail'
                  ? '❌ Failed — check URL'
                  : 'Test Connection'}
              </Text>
            )}
          </TouchableOpacity>
        </View>

        {/* Auto-Apply */}
        <View style={s.section}>
          <Text style={s.sectionTitle}>Auto-Apply</Text>
          <View style={s.row}>
            <View style={s.rowLeft}>
              <Text style={s.label}>Auto-apply to matching jobs</Text>
              <Text style={s.hint}>Automatically apply when a job notification matches your filters</Text>
            </View>
            <Switch
              value={autoApply}
              onValueChange={setAutoApply}
              trackColor={{ false: '#333', true: '#6366f1' }}
              thumbColor={autoApply ? '#fff' : '#aaa'}
            />
          </View>
        </View>

        {/* Notifications */}
        <View style={s.section}>
          <Text style={s.sectionTitle}>Daily Digest</Text>
          <Text style={s.label}>Digest notification hour (0–23)</Text>
          <TextInput
            style={[s.input, s.inputSmall]}
            value={digestHour}
            onChangeText={setDigestHour}
            keyboardType="numeric"
            maxLength={2}
            placeholder="9"
            placeholderTextColor="#555"
          />
          <Text style={s.hint}>You'll get a daily summary notification at this hour</Text>
        </View>

        {/* Filters info */}
        <View style={s.section}>
          <Text style={s.sectionTitle}>Job Filters</Text>
          <Text style={s.hint}>
            Filters (min salary, tech stack, remote requirement) are managed in the web dashboard
            under Settings. Open the web app to configure them.
          </Text>
          <TouchableOpacity
            style={s.outlineBtn}
            onPress={async () => {
              const url = await getBackendUrl();
              const { Linking } = await import('react-native');
              Linking.openURL(url.replace(':3000', ':5173') + '/settings');
            }}
          >
            <Text style={s.outlineBtnText}>Open Web Settings</Text>
          </TouchableOpacity>
        </View>

        {/* Save */}
        <TouchableOpacity style={[s.saveBtn, saving && s.saveBtnDisabled]} onPress={handleSave} disabled={saving}>
          {saving ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <Text style={s.saveBtnText}>Save Settings</Text>
          )}
        </TouchableOpacity>

        <View style={{ height: 40 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f1a' },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20 },
  title: { fontSize: 22, fontWeight: '700', color: '#fff' },
  subtitle: { fontSize: 13, color: '#666', marginTop: 2 },
  section: {
    backgroundColor: '#1a1a2e',
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 14,
    padding: 16,
  },
  sectionTitle: { fontSize: 13, fontWeight: '700', color: '#6366f1', marginBottom: 12, textTransform: 'uppercase', letterSpacing: 0.5 },
  label: { color: '#ccc', fontSize: 13, fontWeight: '500', marginBottom: 8 },
  hint: { color: '#555', fontSize: 11, lineHeight: 16, marginTop: 6 },
  input: {
    backgroundColor: '#0f0f1a',
    borderWidth: 1,
    borderColor: '#333',
    borderRadius: 8,
    padding: 12,
    color: '#fff',
    fontSize: 14,
  },
  inputSmall: { width: 80 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowLeft: { flex: 1, marginRight: 12 },
  testBtn: {
    marginTop: 12,
    backgroundColor: '#444',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  testBtnOk: { backgroundColor: '#16a34a' },
  testBtnFail: { backgroundColor: '#dc2626' },
  testBtnText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  outlineBtn: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: '#6366f1',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
  outlineBtnText: { color: '#6366f1', fontSize: 13, fontWeight: '600' },
  saveBtn: {
    backgroundColor: '#6366f1',
    marginHorizontal: 16,
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  saveBtnDisabled: { opacity: 0.6 },
  saveBtnText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
