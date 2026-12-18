import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal as RNModal, Pressable, ScrollView, StyleSheet, Switch as RNSwitch, Text, TextInput, TextInputProps, View, ViewStyle, StyleProp, TextStyle } from 'react-native';
import { Check, ChevronDown, X } from 'lucide-react-native';
import { badgeColors, colors, font, radius, spacing } from '../theme';

// ---------------------------------------------------------------- layout

export const Card: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle>; accent?: string }> = ({ children, style, accent }) => (
  <View style={[s.card, accent ? { borderColor: accent } : null, style]}>{children}</View>
);

export const Row: React.FC<{ children: React.ReactNode; style?: StyleProp<ViewStyle>; gap?: number; wrap?: boolean; align?: 'center' | 'flex-start' | 'flex-end' }> = ({ children, style, gap = spacing.sm, wrap, align = 'center' }) => (
  <View style={[{ flexDirection: 'row', alignItems: align, gap, flexWrap: wrap ? 'wrap' : 'nowrap' }, style]}>{children}</View>
);

export const Section: React.FC<{ title: string; right?: React.ReactNode; children?: React.ReactNode; style?: StyleProp<ViewStyle> }> = ({ title, right, children, style }) => (
  <View style={[{ marginBottom: spacing.sm }, style]}>
    <Row style={{ justifyContent: 'space-between', marginBottom: spacing.xs }}>
      <Text style={s.sectionTitle}>{title}</Text>
      {right}
    </Row>
    {children}
  </View>
);

export const PageTitle: React.FC<{ title: string; subtitle?: string; right?: React.ReactNode }> = ({ title, subtitle, right }) => (
  <Row style={{ justifyContent: 'space-between', marginBottom: spacing.md }} align="flex-start">
    <View style={{ flex: 1 }}>
      <Text style={s.pageTitle}>{title}</Text>
      {subtitle ? <Text style={s.pageSubtitle}>{subtitle}</Text> : null}
    </View>
    {right}
  </Row>
);

export const Screen: React.FC<{ children: React.ReactNode; refreshControl?: React.ReactElement }> = ({ children, refreshControl }) => (
  <ScrollView style={{ flex: 1, backgroundColor: colors.bgPrimary }} contentContainerStyle={{ padding: spacing.lg, paddingBottom: 40 }} refreshControl={refreshControl} keyboardShouldPersistTaps="handled">
    {children}
  </ScrollView>
);

// ---------------------------------------------------------------- text

export const Muted: React.FC<{ children: React.ReactNode; size?: number; style?: StyleProp<TextStyle> }> = ({ children, size = font.sm, style }) => <Text style={[{ color: colors.textMuted, fontSize: size }, style]}>{children}</Text>;
export const Secondary: React.FC<{ children: React.ReactNode; size?: number; style?: StyleProp<TextStyle> }> = ({ children, size = font.sm, style }) => <Text style={[{ color: colors.textSecondary, fontSize: size }, style]}>{children}</Text>;
export const Body: React.FC<{ children: React.ReactNode; size?: number; style?: StyleProp<TextStyle>; bold?: boolean }> = ({ children, size = font.md, style, bold }) => <Text style={[{ color: colors.textPrimary, fontSize: size, fontWeight: bold ? '700' : '400' }, style]}>{children}</Text>;
export const Mono: React.FC<{ children: React.ReactNode; style?: StyleProp<TextStyle> }> = ({ children, style }) => <Text style={[{ color: colors.textSecondary, fontSize: font.sm, fontFamily: 'monospace', lineHeight: 18 }, style]}>{children}</Text>;

export const Badge: React.FC<{ variant?: string; children: React.ReactNode; color?: string }> = ({ variant = 'pending', children, color }) => {
  const c = badgeColors[variant] || badgeColors.pending;
  return (
    <View style={[s.badge, { backgroundColor: color ? `${color}26` : c.bg }]}>
      <Text style={{ color: color || c.fg, fontSize: font.xs, fontWeight: '600', textTransform: 'capitalize' }}>{children}</Text>
    </View>
  );
};

export const Stat: React.FC<{ label: string; value: string | number; color?: string }> = ({ label, value, color }) => (
  <View style={s.stat}>
    <Text style={{ color: color || colors.textPrimary, fontSize: font.xxl, fontWeight: '700' }}>{value}</Text>
    <Muted size={font.xs}>{label}</Muted>
  </View>
);

export const Empty: React.FC<{ icon?: React.ReactNode; text: string; hint?: string }> = ({ icon, text, hint }) => (
  <View style={{ alignItems: 'center', padding: spacing.xl }}>
    {icon}
    <Secondary style={{ textAlign: 'center', marginTop: spacing.sm }}>{text}</Secondary>
    {hint ? <Muted style={{ textAlign: 'center', marginTop: spacing.xs }}>{hint}</Muted> : null}
  </View>
);

export const Spinner: React.FC<{ size?: 'small' | 'large' }> = ({ size = 'small' }) => <ActivityIndicator size={size} color={colors.brandLight} />;

// ---------------------------------------------------------------- controls

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export const Button: React.FC<{ title: string; onPress?: () => void; variant?: ButtonVariant; size?: 'sm' | 'md' | 'lg'; disabled?: boolean; loading?: boolean; icon?: React.ReactNode; style?: StyleProp<ViewStyle>; textColor?: string }> = ({ title, onPress, variant = 'secondary', size = 'md', disabled, loading, icon, style, textColor }) => {
  const bg = variant === 'primary' ? colors.brand : variant === 'danger' ? colors.red : variant === 'secondary' ? colors.bgCardHover : 'transparent';
  const fg = textColor || (variant === 'ghost' ? colors.textSecondary : '#fff');
  const pad = size === 'sm' ? { paddingVertical: 6, paddingHorizontal: 10 } : size === 'lg' ? { paddingVertical: 14, paddingHorizontal: 18 } : { paddingVertical: 10, paddingHorizontal: 14 };
  return (
    <Pressable onPress={onPress} disabled={disabled || loading} style={({ pressed }) => [s.btn, pad, { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.8 : 1, borderWidth: variant === 'ghost' ? 1 : 0, borderColor: colors.border }, style]}>
      {loading ? <ActivityIndicator size="small" color={fg} /> : icon}
      <Text style={{ color: fg, fontSize: size === 'sm' ? font.sm : font.md, fontWeight: '600' }}>{title}</Text>
    </Pressable>
  );
};

export const Input: React.FC<TextInputProps & { label?: string; hint?: string }> = ({ label, hint, style, ...rest }) => (
  <View style={{ marginBottom: spacing.sm }}>
    {label ? <Text style={s.label}>{label}</Text> : null}
    <TextInput placeholderTextColor={colors.textMuted} style={[s.input, style]} {...rest} />
    {hint ? <Muted size={font.xs}>{hint}</Muted> : null}
  </View>
);

export const TextArea: React.FC<TextInputProps & { label?: string; rows?: number }> = ({ label, rows = 5, style, ...rest }) => (
  <View style={{ marginBottom: spacing.sm }}>
    {label ? <Text style={s.label}>{label}</Text> : null}
    <TextInput multiline textAlignVertical="top" placeholderTextColor={colors.textMuted} style={[s.input, { minHeight: rows * 20 + 16, lineHeight: 20 }, style]} {...rest} />
  </View>
);

export const Toggle: React.FC<{ label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }> = ({ label, value, onChange, hint }) => (
  <Row style={{ justifyContent: 'space-between', paddingVertical: 6 }}>
    <View style={{ flex: 1, paddingRight: spacing.sm }}>
      <Text style={{ color: colors.textPrimary, fontSize: font.md }}>{label}</Text>
      {hint ? <Muted size={font.xs}>{hint}</Muted> : null}
    </View>
    <RNSwitch value={value} onValueChange={onChange} trackColor={{ false: colors.bgCardHover, true: colors.brandDark }} thumbColor={value ? colors.brandLight : colors.textSecondary} />
  </Row>
);

/** A select rendered as a button that opens a list sheet (native pickers vary too much between devices). */
export const Select: React.FC<{ label?: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; style?: StyleProp<ViewStyle> }> = ({ label, value, options, onChange, style }) => {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value)?.label || value || 'Select';
  return (
    <View style={[{ marginBottom: spacing.sm }, style]}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <Pressable onPress={() => setOpen(true)} style={[s.input, { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}>
        <Text style={{ color: colors.textPrimary, fontSize: font.md }}>{current}</Text>
        <ChevronDown size={16} color={colors.textMuted} />
      </Pressable>
      <Sheet visible={open} onClose={() => setOpen(false)} title={label || 'Select'}>
        {options.map((o) => (
          <Pressable key={o.value} onPress={() => { onChange(o.value); setOpen(false); }} style={[s.option, o.value === value ? { backgroundColor: colors.bgCardHover } : null]}>
            <Text style={{ color: colors.textPrimary, fontSize: font.md, flex: 1 }}>{o.label}</Text>
            {o.value === value ? <Check size={16} color={colors.brandLight} /> : null}
          </Pressable>
        ))}
      </Sheet>
    </View>
  );
};

export const Checkbox: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label?: string }> = ({ checked, onChange, label }) => (
  <Pressable onPress={() => onChange(!checked)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <View style={[s.checkbox, checked ? { backgroundColor: colors.brand, borderColor: colors.brand } : null]}>{checked ? <Check size={14} color="#fff" /> : null}</View>
    {label ? <Text style={{ color: colors.textPrimary, fontSize: font.md }}>{label}</Text> : null}
  </Pressable>
);

// ---------------------------------------------------------------- overlays

export const Sheet: React.FC<{ visible: boolean; onClose: () => void; title?: string; children: React.ReactNode; full?: boolean }> = ({ visible, onClose, title, children, full }) => (
  <RNModal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <Pressable style={s.overlay} onPress={onClose} />
    <View style={[s.sheet, full ? { maxHeight: '92%' } : null]}>
      <Row style={{ justifyContent: 'space-between', marginBottom: spacing.sm }}>
        <Text style={{ color: colors.textPrimary, fontSize: font.lg, fontWeight: '700', flex: 1 }}>{title}</Text>
        <Pressable onPress={onClose} hitSlop={10}><X size={20} color={colors.textSecondary} /></Pressable>
      </Row>
      <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
    </View>
  </RNModal>
);

export interface ToastMessage {
  id: number;
  text: string;
  kind: 'info' | 'success' | 'error';
}

const toastListeners = new Set<(t: ToastMessage) => void>();
let toastId = 0;
export const toast = {
  show: (text: string, kind: ToastMessage['kind'] = 'info') => toastListeners.forEach((l) => l({ id: ++toastId, text, kind })),
  success: (text: string) => toast.show(text, 'success'),
  error: (text: string) => toast.show(text, 'error'),
};

/** Mount once at the root; shows the last few toasts at the bottom like react-hot-toast on the board. */
export const ToastHost: React.FC = () => {
  const [items, setItems] = useState<ToastMessage[]>([]);
  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  useEffect(() => {
    const pending = timers.current;
    const l = (t: ToastMessage) => {
      setItems((cur) => [...cur.slice(-2), t]);
      pending[t.id] = setTimeout(() => setItems((cur) => cur.filter((x) => x.id !== t.id)), t.kind === 'error' ? 6000 : 3500);
    };
    toastListeners.add(l);
    return () => {
      toastListeners.delete(l);
      Object.values(pending).forEach(clearTimeout);
    };
  }, []);
  if (!items.length) return null;
  return (
    <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: 80, gap: 6 }}>
      {items.map((t) => (
        <View key={t.id} style={[s.toast, { borderLeftColor: t.kind === 'error' ? colors.red : t.kind === 'success' ? colors.green : colors.brand }]}>
          <Text style={{ color: colors.textPrimary, fontSize: font.sm }}>{t.text}</Text>
        </View>
      ))}
    </View>
  );
};

const s = StyleSheet.create({
  card: { backgroundColor: colors.bgCard, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, marginBottom: spacing.md },
  sectionTitle: { color: colors.textMuted, fontSize: font.xs, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.5 },
  pageTitle: { color: colors.textPrimary, fontSize: font.xxl, fontWeight: '700' },
  pageSubtitle: { color: colors.textSecondary, fontSize: font.sm, marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, alignSelf: 'flex-start' },
  stat: { flex: 1, minWidth: 90, backgroundColor: colors.bgSecondary, borderRadius: radius.sm, padding: spacing.sm, borderWidth: 1, borderColor: colors.border },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: radius.sm },
  label: { color: colors.textSecondary, fontSize: font.xs, fontWeight: '600', marginBottom: 4 },
  input: { backgroundColor: colors.bgSecondary, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, color: colors.textPrimary, paddingHorizontal: 10, paddingVertical: 9, fontSize: font.md },
  option: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 8, borderRadius: radius.sm },
  checkbox: { width: 18, height: 18, borderRadius: 4, borderWidth: 1, borderColor: colors.textMuted, alignItems: 'center', justifyContent: 'center' },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '80%', backgroundColor: colors.bgCard, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border },
  toast: { backgroundColor: colors.bgCardHover, borderRadius: radius.sm, padding: 10, borderLeftWidth: 3, borderWidth: 1, borderColor: colors.border },
});
