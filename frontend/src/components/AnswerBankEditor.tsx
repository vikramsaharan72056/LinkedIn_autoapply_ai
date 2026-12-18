import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiClient } from '../lib/api';

/**
 * Edits the two sources the Easy Apply engine answers from:
 *  - the structured profile (settings.profile)
 *  - the persistent question -> answer bank
 */
export const AnswerBankEditor: React.FC = () => {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ['settings'], queryFn: apiClient.getSettings });
  const bank = useQuery({ queryKey: ['answer-bank'], queryFn: apiClient.getAnswerBank });
  const [profile, setProfile] = useState<any | null>(null);
  const [newQ, setNewQ] = useState('');
  const [newA, setNewA] = useState('');
  const [skillsText, setSkillsText] = useState<string | null>(null);

  const p = profile ?? settings.data?.profile ?? null;

  const saveProfile = useMutation({
    mutationFn: () => {
      const experienceYears: Record<string, number> = {};
      (skillsText ?? Object.entries(p.experienceYears || {}).map(([k, v]) => `${k}: ${v}`).join('\n'))
        .split('\n')
        .forEach((line) => {
          const m = line.match(/^\s*([^:]+?)\s*:\s*(\d+(\.\d+)?)\s*$/);
          if (m) experienceYears[m[1].toLowerCase()] = parseFloat(m[2]);
        });
      return apiClient.updateSettings({ profile: { ...p, experienceYears } });
    },
    onSuccess: () => {
      toast.success('Profile saved');
      qc.invalidateQueries({ queryKey: ['settings'] });
    },
    onError: () => toast.error('Failed to save profile'),
  });

  const upsert = useMutation({
    mutationFn: ({ q, a }: { q: string; a: string }) => apiClient.upsertAnswer(q, a),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['answer-bank'] });
      setNewQ('');
      setNewA('');
    },
  });
  const remove = useMutation({
    mutationFn: (q: string) => apiClient.deleteAnswer(q),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['answer-bank'] }),
  });

  if (!p) return <div className="skeleton" style={{ height: '200px' }} />;

  const set = (k: string, v: any) => setProfile({ ...p, [k]: v });
  const field = (label: string, key: string, type: 'text' | 'number' = 'text') => (
    <div className="form-group" key={key}>
      <label className="form-label">{label}</label>
      <input
        className="form-input"
        type={type}
        value={p[key] ?? ''}
        onChange={(e) => set(key, type === 'number' ? parseFloat(e.target.value || '0') : e.target.value)}
      />
    </div>
  );
  const toggle = (label: string, key: string) => (
    <label key={key} style={{ display: 'flex', gap: '8px', alignItems: 'center', fontSize: '13px' }}>
      <input type="checkbox" checked={!!p[key]} onChange={(e) => set(key, e.target.checked)} /> {label}
    </label>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <h3 style={{ fontSize: '15px', fontWeight: 600 }}>Form answer profile</h3>
          <button className="btn btn-primary btn-sm" onClick={() => saveProfile.mutate()} disabled={saveProfile.isPending}>
            <Save size={14} /> Save profile
          </button>
        </div>
        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
          Every Easy Apply field is answered from this profile first, then from the answer bank, then by Claude with the job context. Keep it accurate; recruiters screen on these numbers.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px' }}>
          {field('Full name', 'fullName')}
          {field('Email', 'email')}
          {field('Phone (digits only)', 'phone')}
          {field('Phone country code', 'phoneCountryCode')}
          {field('City', 'city')}
          {field('State', 'state')}
          {field('Country', 'country')}
          {field('LinkedIn URL', 'linkedinUrl')}
          {field('GitHub URL', 'githubUrl')}
          {field('Portfolio URL', 'portfolioUrl')}
          {field('Notice period (text)', 'noticePeriod')}
          {field('Notice period (days)', 'noticePeriodDays', 'number')}
          {field('Current CTC (LPA)', 'currentCtcLpa', 'number')}
          {field('Expected CTC min (LPA)', 'expectedCtcLpaMin', 'number')}
          {field('Expected CTC max (LPA)', 'expectedCtcLpaMax', 'number')}
          {field('Expected CTC single (LPA)', 'expectedCtcSingleLpa', 'number')}
          {field('Total experience (years)', 'totalExperienceYears', 'number')}
          {field('Highest education', 'highestEducation')}
          {field('Gender (for forms)', 'gender')}
        </div>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', margin: '10px 0 16px' }}>
          {toggle('Open to remote', 'openToRemote')}
          {toggle('Open to relocation', 'openToRelocation')}
          {toggle('Requires visa sponsorship', 'requiresVisaSponsorship')}
          {toggle('Legally authorised to work', 'legallyAuthorized')}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label">Years per skill (one per line: skill: years)</label>
            <textarea
              className="form-input"
              rows={10}
              style={{ fontFamily: 'JetBrains Mono', fontSize: '12px' }}
              value={skillsText ?? Object.entries(p.experienceYears || {}).map(([k, v]) => `${k}: ${v}`).join('\n')}
              onChange={(e) => setSkillsText(e.target.value)}
            />
          </div>
          <div className="form-group">
            <label className="form-label">Canned answers (JSON: key -&gt; text)</label>
            <textarea
              className="form-input"
              rows={10}
              style={{ fontFamily: 'JetBrains Mono', fontSize: '12px' }}
              value={typeof p.cannedAnswers === 'string' ? p.cannedAnswers : JSON.stringify(p.cannedAnswers || {}, null, 2)}
              onChange={(e) => {
                try {
                  set('cannedAnswers', JSON.parse(e.target.value));
                } catch {
                  set('cannedAnswers', e.target.value);
                }
              }}
            />
          </div>
        </div>
      </div>

      <div className="card">
        <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '6px' }}>Answer bank</h3>
        <p style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
          Each unique screening question is answered once and reused. Answers you add here override anything Claude guessed.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '8px', marginBottom: '14px' }}>
          <input className="form-input" placeholder="Question as LinkedIn asks it" value={newQ} onChange={(e) => setNewQ(e.target.value)} />
          <input className="form-input" placeholder="Answer" value={newA} onChange={(e) => setNewA(e.target.value)} />
          <button className="btn btn-primary" disabled={!newQ || !newA} onClick={() => upsert.mutate({ q: newQ, a: newA })}>
            <Plus size={14} /> Add
          </button>
        </div>
        {bank.isLoading ? (
          <div className="skeleton" style={{ height: '80px' }} />
        ) : (bank.data || []).length === 0 ? (
          <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Empty. It fills up as you apply.</div>
        ) : (
          <div className="table-container" style={{ maxHeight: '420px', overflow: 'auto' }}>
            <table>
              <thead>
                <tr>
                  <th>Question</th>
                  <th>Answer</th>
                  <th>Source</th>
                  <th>Uses</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {(bank.data || []).map((e) => (
                  <tr key={e.question}>
                    <td style={{ fontSize: '12px' }}>{e.question}</td>
                    <td style={{ fontSize: '12px' }}>
                      <input
                        className="form-input"
                        defaultValue={e.answer}
                        style={{ padding: '4px 8px', fontSize: '12px' }}
                        onBlur={(ev) => ev.target.value !== e.answer && upsert.mutate({ q: e.question, a: ev.target.value })}
                      />
                    </td>
                    <td style={{ fontSize: '11px', color: e.answer ? 'var(--text-muted)' : 'var(--accent-yellow)', fontWeight: e.answer ? 400 : 700 }}>{e.answer ? e.source : 'needs your answer'}</td>
                    <td style={{ fontSize: '11px' }}>{e.uses}</td>
                    <td>
                      <button className="btn btn-ghost btn-sm" onClick={() => remove.mutate(e.question)}>
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
