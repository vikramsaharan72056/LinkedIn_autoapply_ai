import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePendingFollowUps } from '../hooks/useApplications';
import { updateFollowUpStatus, FollowUp } from '../api';

function MessageModal({
  followUp,
  onClose,
}: {
  followUp: FollowUp | null;
  onClose: () => void;
}) {
  if (!followUp) return null;
  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={m.overlay}>
        <View style={m.container}>
          <Text style={m.title}>Follow-up Message</Text>
          <Text style={m.company}>
            {followUp.application?.job.company} — {followUp.application?.job.title}
          </Text>
          <ScrollView style={m.messageBox}>
            <Text style={m.message}>{followUp.message}</Text>
          </ScrollView>
          <TouchableOpacity style={m.closeBtn} onPress={onClose}>
            <Text style={m.closeBtnText}>Close</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

export function PendingApprovalScreen() {
  const { followUps, loading, refetch } = usePendingFollowUps();
  const [processing, setProcessing] = useState<string | null>(null);
  const [selectedFollowUp, setSelectedFollowUp] = useState<FollowUp | null>(null);

  async function handleApprove(id: string) {
    setProcessing(id);
    try {
      await updateFollowUpStatus(id, 'SENT');
      await refetch();
    } catch {
      Alert.alert('Error', 'Failed to approve follow-up. Check your connection.');
    } finally {
      setProcessing(null);
    }
  }

  async function handleSkip(id: string) {
    setProcessing(id);
    try {
      await updateFollowUpStatus(id, 'SKIPPED');
      await refetch();
    } catch {
      Alert.alert('Error', 'Failed to skip follow-up.');
    } finally {
      setProcessing(null);
    }
  }

  return (
    <SafeAreaView style={s.container}>
      <View style={s.header}>
        <Text style={s.title}>Pending Approvals</Text>
        <Text style={s.subtitle}>Review Claude-generated follow-up messages</Text>
      </View>

      {loading ? (
        <ActivityIndicator color="#6366f1" style={{ marginTop: 40 }} />
      ) : followUps.length === 0 ? (
        <View style={s.emptyState}>
          <Text style={s.emptyIcon}>✅</Text>
          <Text style={s.emptyText}>No pending follow-ups</Text>
          <Text style={s.emptySubtext}>
            Follow-ups are auto-generated 7 days after applying with no response
          </Text>
        </View>
      ) : (
        <ScrollView showsVerticalScrollIndicator={false} style={s.list}>
          <Text style={s.countBadge}>{followUps.length} pending</Text>
          {followUps.map((fu) => (
            <View key={fu.id} style={s.card}>
              <View style={s.cardHeader}>
                <View>
                  <Text style={s.company}>{fu.application?.job.company || 'Unknown'}</Text>
                  <Text style={s.role}>{fu.application?.job.title || '—'}</Text>
                </View>
                <View style={s.scheduledBadge}>
                  <Text style={s.scheduledText}>
                    Due {new Date(fu.scheduledAt).toLocaleDateString('en-IN', {
                      day: 'numeric',
                      month: 'short',
                    })}
                  </Text>
                </View>
              </View>

              <Text style={s.messagePreview} numberOfLines={3}>
                {fu.message}
              </Text>

              <View style={s.actions}>
                <TouchableOpacity
                  style={s.viewBtn}
                  onPress={() => setSelectedFollowUp(fu)}
                >
                  <Text style={s.viewBtnText}>View Full</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={s.skipBtn}
                  onPress={() => handleSkip(fu.id)}
                  disabled={processing === fu.id}
                >
                  <Text style={s.skipBtnText}>Skip</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.approveBtn, processing === fu.id && s.disabledBtn]}
                  onPress={() => handleApprove(fu.id)}
                  disabled={processing === fu.id}
                >
                  {processing === fu.id ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Text style={s.approveBtnText}>Approve & Send</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      <MessageModal
        followUp={selectedFollowUp}
        onClose={() => setSelectedFollowUp(null)}
      />
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f1a' },
  header: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20 },
  title: { fontSize: 22, fontWeight: '700', color: '#fff' },
  subtitle: { fontSize: 13, color: '#666', marginTop: 2 },
  emptyState: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40 },
  emptyIcon: { fontSize: 48, marginBottom: 16 },
  emptyText: { color: '#aaa', fontSize: 16, fontWeight: '600', textAlign: 'center' },
  emptySubtext: { color: '#555', fontSize: 12, marginTop: 8, textAlign: 'center', lineHeight: 18 },
  list: { flex: 1 },
  countBadge: {
    color: '#6366f1',
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 20,
    marginBottom: 8,
  },
  card: {
    backgroundColor: '#1a1a2e',
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#2a2a3e',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 10,
  },
  company: { color: '#fff', fontSize: 15, fontWeight: '600' },
  role: { color: '#888', fontSize: 12, marginTop: 2 },
  scheduledBadge: {
    backgroundColor: '#f59e0b22',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#f59e0b',
  },
  scheduledText: { color: '#f59e0b', fontSize: 11, fontWeight: '600' },
  messagePreview: {
    color: '#aaa',
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 14,
    borderLeftWidth: 2,
    borderLeftColor: '#6366f1',
    paddingLeft: 10,
  },
  actions: { flexDirection: 'row', gap: 8 },
  viewBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#444',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  viewBtnText: { color: '#aaa', fontSize: 12, fontWeight: '600' },
  skipBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: '#ef4444',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  skipBtnText: { color: '#ef4444', fontSize: 12, fontWeight: '600' },
  approveBtn: {
    flex: 2,
    backgroundColor: '#6366f1',
    borderRadius: 8,
    paddingVertical: 8,
    alignItems: 'center',
  },
  disabledBtn: { opacity: 0.6 },
  approveBtnText: { color: '#fff', fontSize: 12, fontWeight: '600' },
});

const m = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'flex-end',
  },
  container: {
    backgroundColor: '#1a1a2e',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '80%',
  },
  title: { color: '#fff', fontSize: 17, fontWeight: '700', marginBottom: 4 },
  company: { color: '#888', fontSize: 13, marginBottom: 16 },
  messageBox: {
    backgroundColor: '#0f0f1a',
    borderRadius: 10,
    padding: 16,
    marginBottom: 16,
    maxHeight: 300,
  },
  message: { color: '#ddd', fontSize: 14, lineHeight: 22 },
  closeBtn: {
    backgroundColor: '#6366f1',
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
  },
  closeBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },
});
