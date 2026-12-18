import React from 'react';
import { NavLink } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../lib/api';
import { usePlatform } from '../lib/platform';
import {
  LayoutDashboard,
  BriefcaseBusiness,
  User,
  Settings,
  Zap,
  MessageSquare,
  TrendingUp,
  MessageCircle,
  Globe,
} from 'lucide-react';

const navItems = [
  {
    section: 'Main',
    items: [
      { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
      { to: '/applications', icon: BriefcaseBusiness, label: 'Applications' },
      { to: '/apply', icon: Zap, label: 'Apply Now', highlight: true },
      { to: '/outreach', icon: MessageSquare, label: 'HR messages', badge: 'outreach' },
      { to: '/employer-site-jobs', icon: Globe, label: 'Employer-site jobs' },
    ],
  },
  {
    section: 'Analytics',
    items: [
      { to: '/analytics', icon: TrendingUp, label: 'Analytics' },
      { to: '/follow-ups', icon: MessageSquare, label: 'Follow-ups' },
    ],
  },
  {
    section: 'Account',
    items: [
      { to: '/whatsapp', icon: MessageCircle, label: 'WhatsApp' },
      { to: '/profile', icon: User, label: 'Profile' },
      { to: '/settings', icon: Settings, label: 'Settings' },
    ],
  },
];

const hiristNavItems = [
  {
    section: 'Hirist',
    items: [
      { to: '/hirist/apply', icon: Zap, label: 'Hirist board', highlight: true },
      { to: '/hirist/applications', icon: BriefcaseBusiness, label: 'Applications' },
    ],
  },
  {
    section: 'Account',
    items: [
      { to: '/whatsapp', icon: MessageCircle, label: 'WhatsApp' },
      { to: '/profile', icon: User, label: 'Profile' },
      { to: '/settings', icon: Settings, label: 'Settings' },
    ],
  },
];

const jobSearchNavItems = [
  {
    section: 'Job Search',
    items: [{ to: '/jobsearch', icon: Zap, label: 'Framework board', highlight: true }],
  },
  {
    section: 'Account',
    items: [
      { to: '/whatsapp', icon: MessageCircle, label: 'WhatsApp' },
      { to: '/profile', icon: User, label: 'Profile' },
      { to: '/settings', icon: Settings, label: 'Settings' },
    ],
  },
];

const contractsNavItems = [
  {
    section: 'Contracts',
    items: [
      { to: '/contracts', icon: Zap, label: 'Contract leads', highlight: true },
      { to: '/contracts/templates', icon: MessageSquare, label: 'Proposals & playbooks' },
    ],
  },
  {
    section: 'Account',
    items: [
      { to: '/profile', icon: User, label: 'Profile' },
      { to: '/settings', icon: Settings, label: 'Settings' },
    ],
  },
];

export const Sidebar: React.FC = () => {
  const { platform, label } = usePlatform();
  const sections = platform === 'hirist' ? hiristNavItems : platform === 'jobsearch' ? jobSearchNavItems : platform === 'contracts' ? contractsNavItems : navItems;
  // Drafts waiting for the owner's Send; shown as a badge so they are never buried in a job panel.
  const outreach = useQuery({ queryKey: ['outreach', 'all'], queryFn: apiClient.outreachList, refetchInterval: 30000, retry: false });
  const waiting = (outreach.data || []).filter((r) => !!r.contact && (r.status === 'draft' || r.status === 'sending')).length;
  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <h1>⚡ AutoApply AI</h1>
        <span>{label} · Powered by Claude</span>
      </div>

      <nav className="sidebar-nav">
        {sections.map((section) => (
          <div key={section.section} className="nav-section">
            <div className="nav-section-label">{section.section}</div>
            {section.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/' || item.to === '/contracts'}
                className={({ isActive }) =>
                  `nav-item ${isActive ? 'active' : ''} ${(item as any).highlight ? 'highlight' : ''}`
                }
              >
                <item.icon className="nav-icon" size={18} />
                {item.label}
                {(item as any).badge === 'outreach' && waiting > 0 && <span className="nav-badge" title="HR messages waiting for your Send">{waiting}</span>}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>

      <div className="sidebar-footer">
        <div className="status-indicator">
          <div className="status-dot" />
          <span>System Active</span>
        </div>
      </div>
    </aside>
  );
};
