import React from 'react';
import {
  ShieldCheck,
  FileBadge,
  IdCard,
  Truck,
  ClipboardCheck,
  Fuel,
  Scale,
  MapPin,
  FileText,
  AlertTriangle,
  Wrench,
  Globe,
  Radio,
  Receipt,
  Lock,
  Thermometer,
  Leaf,
  Flame,
  Award,
  FolderOpen,
} from 'lucide-react';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  'shield-check': ShieldCheck,
  'file-badge': FileBadge,
  'id-card': IdCard,
  truck: Truck,
  'clipboard-check': ClipboardCheck,
  fuel: Fuel,
  scale: Scale,
  'map-pin': MapPin,
  'file-text': FileText,
  'alert-triangle': AlertTriangle,
  wrench: Wrench,
  globe: Globe,
  radio: Radio,
  receipt: Receipt,
  lock: Lock,
  thermometer: Thermometer,
  leaf: Leaf,
  flame: Flame,
  award: Award,
  'folder-open': FolderOpen,
};

export const AVAILABLE_ICON_KEYS = Object.keys(ICON_MAP);

export function DynamicIcon({
  iconKey,
  customIconUrl,
  className = 'w-5 h-5',
}: {
  iconKey: string;
  customIconUrl?: string | null;
  className?: string;
}) {
  if (customIconUrl) {
    return (
      <img
        src={customIconUrl}
        alt={iconKey}
        className={`${className} object-contain`}
      />
    );
  }
  const Icon = ICON_MAP[iconKey] || FileText;
  return <Icon className={className} />;
}
