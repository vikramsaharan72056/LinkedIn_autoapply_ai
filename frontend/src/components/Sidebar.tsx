import React from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  BriefcaseBusiness,
  User,
  Settings,
  Zap,
  MessageSquare,
  TrendingUp,
} from 'lucide-react';

const navItems = [
  {
    section: 'Main',
    items: [
      { to: '/', icon: LayoutDashboard, label: 'Dashboard' },
      { to: '/applications', icon: BriefcaseBusiness, label: 'Applications' },
      { to: '/apply', icon: Zap, label: 'Apply Now', highlight: true },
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
      { to: '/profile', icon: User, label: 'Profile' },
      { to: '/settings', icon: Settings, label: 'Settings' },
    ],
  },
];

export const Sidebar: React.FC = () => {
  const location = useLocation();

  return (
    <aside className="sidebar">
      <div className="sidebar-logo">
        <h1>⚡ AutoApply AI</h1>
        <span>Powered by Claude</span>
      </div>

      <nav className="sidebar-nav">
        {navItems.map((section) => (
          <div key={section.section} className="nav-section">
            <div className="nav-section-label">{section.section}</div>
            {section.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `nav-item ${isActive ? 'active' : ''} ${item.highlight ? 'highlight' : ''}`
                }
              >
                <item.icon className="nav-icon" size={18} />
                {item.label}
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
